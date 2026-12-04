-- Owner-approved initial SAR prices: 3 / 6 / 12 months. These remain drafts.
-- Never overwrite an existing price or alter an active/contracted plan.
UPDATE mk_plans SET price_halalas=CASE months WHEN 3 THEN 90000 WHEN 6 THEN 150000 WHEN 12 THEN 300000 END
WHERE id IN ('quarterly-v1','half-yearly-v1','yearly-v1') AND price_halalas IS NULL
  AND NOT enabled AND provisioning_state='draft'
  AND NOT EXISTS(SELECT 1 FROM mk_subscriptions s WHERE s.plan_id=mk_plans.id);
