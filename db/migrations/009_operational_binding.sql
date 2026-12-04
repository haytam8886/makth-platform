-- Explicit company -> operational tenant binding. No live legacy data is imported.
CREATE TABLE mk_company_operations (
  company_id text PRIMARY KEY REFERENCES mk_companies(id),
  tenant_id text NOT NULL UNIQUE CHECK(tenant_id=company_id),
  owner_legacy_user_id text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON mk_company_operations FROM PUBLIC,sora_app;

-- Scope comes from the authenticated server session, never a submitted tenant id.
-- Company lock precedes the operational write lock, serializing suspension with work.
CREATE FUNCTION mk_operational_policy(p_tenant text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE c record; entitlement record; k text; n numeric;
BEGIN
  IF p_tenant IS DISTINCT FROM nullif(current_setting('app.tenant_id',true),'') THEN
    RAISE EXCEPTION 'MAKTH_SCOPE_REQUIRED' USING ERRCODE='42501';
  END IF;
  SELECT id,status INTO c FROM mk_companies WHERE id=p_tenant FOR SHARE;
  IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM mk_company_operations WHERE company_id=p_tenant AND tenant_id=p_tenant) THEN
    RAISE EXCEPTION 'MAKTH_COMPANY_UNAVAILABLE' USING ERRCODE='P0001';
  END IF;
  IF c.status<>'approved' THEN
    RAISE EXCEPTION 'MAKTH_COMPANY_BLOCKED' USING ERRCODE='P0001',DETAIL=c.status;
  END IF;
  SELECT p.limits,s.trial_end,s.paid_through INTO entitlement FROM mk_subscriptions s JOIN mk_plans p ON p.id=s.plan_id
    WHERE s.company_id=p_tenant AND (s.paid_through>clock_timestamp() OR s.trial_end>clock_timestamp())
    ORDER BY s.created_at DESC,s.id DESC LIMIT 1;
  IF NOT FOUND THEN RAISE EXCEPTION 'MAKTH_SUBSCRIPTION_REQUIRED' USING ERRCODE='P0001'; END IF;
  FOREACH k IN ARRAY ARRAY['hotels','rooms','users'] LOOP
    IF jsonb_typeof(entitlement.limits->k) IS DISTINCT FROM 'number' OR coalesce(entitlement.limits->>k,'') !~ '^[1-9][0-9]{0,6}$' THEN
      RAISE EXCEPTION 'MAKTH_PLAN_INCOMPLETE' USING ERRCODE='P0001';
    END IF;
    n:=(entitlement.limits->>k)::numeric;
    IF n>1000000 THEN RAISE EXCEPTION 'MAKTH_PLAN_INCOMPLETE' USING ERRCODE='P0001'; END IF;
  END LOOP;
  RETURN jsonb_build_object('limits',entitlement.limits,'trialEnd',entitlement.trial_end,'paidThrough',entitlement.paid_through);
END $$;
REVOKE ALL ON FUNCTION mk_operational_policy(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION mk_operational_policy(text) TO sora_app;

-- All catalogue write paths, including bulk creation and reactivation, share
-- this database enforcement. A rejected batch rolls back its new hotel too.
CREATE FUNCTION mk_enforce_resource_quota() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE policy jsonb; maximum int; used int; kind text; new_unit int:=1; old_unit int:=0;
BEGIN
  -- Logging out may revoke a session after service access has expired.
  IF TG_TABLE_NAME='users' AND TG_OP='UPDATE' AND NEW.tenant_id=OLD.tenant_id AND NEW.id=OLD.id
    AND NEW.tenant_id=current_setting('app.tenant_id',true)
    AND NEW.data-'session_v'=OLD.data-'session_v'
    AND (NEW.data->>'session_v')::bigint=coalesce((OLD.data->>'session_v')::bigint,1)+1 THEN RETURN NEW; END IF;
  IF TG_OP='UPDATE' AND (NEW.tenant_id<>OLD.tenant_id OR NEW.id<>OLD.id) THEN
    RAISE EXCEPTION 'MAKTH_SCOPE_REQUIRED' USING ERRCODE='42501';
  END IF;
  policy:=mk_operational_policy(NEW.tenant_id);
  PERFORM pg_advisory_xact_lock(hashtext(NEW.tenant_id));
  IF TG_TABLE_NAME='hotels' THEN
    kind:='hotels';
    SELECT count(*) INTO used FROM hotels WHERE tenant_id=NEW.tenant_id AND id<>NEW.id;
    IF TG_OP='UPDATE' THEN old_unit:=1; END IF;
  ELSIF TG_TABLE_NAME='locations' THEN
    kind:='rooms';new_unit:=CASE WHEN coalesce((NEW.data->>'active')::boolean,true) THEN 1 ELSE 0 END;
    SELECT count(*) INTO used FROM locations WHERE tenant_id=NEW.tenant_id AND id<>NEW.id AND coalesce((data->>'active')::boolean,true);
    IF TG_OP='UPDATE' THEN old_unit:=CASE WHEN coalesce((OLD.data->>'active')::boolean,true) THEN 1 ELSE 0 END; END IF;
  ELSE
    kind:='users';
    IF NEW.id IN ('u_gb_'||NEW.tenant_id,'u_gbt_'||NEW.tenant_id) THEN
      IF NEW.data->>'pin_hmac' IS NOT NULL OR NEW.data->>'role' IS DISTINCT FROM 'reporter' THEN
        RAISE EXCEPTION 'MAKTH_SYSTEM_ACCOUNT' USING ERRCODE='P0001';
      END IF;
      RETURN NEW;
    END IF;
    new_unit:=CASE WHEN coalesce((NEW.data->>'active')::boolean,true) THEN 1 ELSE 0 END;
    SELECT count(*) INTO used FROM users WHERE tenant_id=NEW.tenant_id AND id<>NEW.id
      AND id NOT IN ('u_gb_'||NEW.tenant_id,'u_gbt_'||NEW.tenant_id) AND coalesce((data->>'active')::boolean,true);
    IF TG_OP='UPDATE' THEN old_unit:=CASE WHEN coalesce((OLD.data->>'active')::boolean,true) THEN 1 ELSE 0 END; END IF;
  END IF;
  maximum:=(policy->'limits'->>kind)::int;
  IF new_unit>old_unit AND used+new_unit>maximum THEN
    RAISE EXCEPTION 'MAKTH_PLAN_LIMIT' USING ERRCODE='P0001',DETAIL=kind;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION mk_enforce_resource_quota() FROM PUBLIC;
CREATE TRIGGER mk_hotels_quota BEFORE INSERT OR UPDATE ON hotels FOR EACH ROW EXECUTE FUNCTION mk_enforce_resource_quota();
CREATE TRIGGER mk_locations_quota BEFORE INSERT OR UPDATE ON locations FOR EACH ROW EXECUTE FUNCTION mk_enforce_resource_quota();
CREATE TRIGGER mk_users_quota BEFORE INSERT OR UPDATE ON users FOR EACH ROW EXECUTE FUNCTION mk_enforce_resource_quota();

-- A code presented at another company's URL must not be consumed there.
CREATE FUNCTION mk_pass_code_scoped(p_h text,p_tenant text) RETURNS jsonb
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=public,pg_temp AS $$
  UPDATE login_pass SET used_at=now() WHERE h=p_h AND tenant_id=p_tenant AND kind='code' AND used_at IS NULL AND exp>now()
    RETURNING jsonb_build_object('tenant_id',tenant_id,'user_id',user_id)
$$;
REVOKE ALL ON FUNCTION mk_pass_code_scoped(text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION mk_pass_code_scoped(text,text) TO sora_app;
