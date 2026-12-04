"use client";
import { useEffect, useState, type ReactNode } from "react";
import { api, date, statuses } from "./client";
export type Row = Record<string, any>;
export type Perform = (action: () => Promise<void>) => Promise<boolean>;
export function useResource(url: string, revision = 0) {
  const [state, setState] = useState<{ data: Row | null; error: string }>({
    data: null,
    error: "",
  });
  useEffect(() => {
    let alive = true;
    setState({ data: null, error: "" });
    api(url)
      .then((data) => {
        if (alive) setState({ data, error: "" });
      })
      .catch((e) => {
        if (alive) setState({ data: null, error: e.message });
      });
    return () => {
      alive = false;
    };
  }, [url, revision]);
  return state;
}
export function ResourceState({ error }: { error?: string }) {
  return (
    <div
      className={"mk-message" + (error ? " error" : "")}
      role={error ? "alert" : "status"}
    >
      {error || "جارٍ تحميل البيانات…"}
      {error?.includes("التحقق") && (
        <p>
          <a href="/account?mode=security">إعداد التحقق بخطوتين</a>
        </p>
      )}
    </div>
  );
}
export function Empty({
  children = "لا توجد سجلات مطابقة.",
}: {
  children?: ReactNode;
}) {
  return <p className="mka-empty">{children}</p>;
}
export function Tag({ value }: { value?: string }) {
  const labels: Record<string, string> = {
    open: "جديد",
    waiting: "بانتظار العميل",
    resolved: "تم الحل",
    COMPLETED: "مكتمل",
    PENDING: "قيد الانتظار",
    FAILED: "فشل",
    draft: "مسودة",
    ready: "جاهزة",
    review: "تحتاج مراجعة",
  };
  return (
    <span
      className={
        "mk-tag " +
        (["pending", "suspended", "PAST_DUE", "FAILED", "review"].includes(
          value || "",
        )
          ? "warn"
          : "")
      }
    >
      {statuses[value || ""] || labels[value || ""] || value || "لم يبدأ"}
    </span>
  );
}
export const money = (value: unknown) =>
  value === null || value === undefined
    ? "غير محدد"
    : new Intl.NumberFormat("ar-SA", {
        style: "currency",
        currency: "SAR",
        numberingSystem: "latn",
      }).format(Number(value) / 100);
export function Stat({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="mka-stat">
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}
export function Field({
  label,
  ...props
}: React.InputHTMLAttributes<HTMLInputElement> & { label: string }) {
  return (
    <label className="mk-label">
      {label}
      <input className="mk-input" {...props} />
    </label>
  );
}
export function Table({
  head,
  rows,
  empty,
}: {
  head: string[];
  rows: ReactNode[][];
  empty?: string;
}) {
  return rows.length ? (
    <div className="mk-table-wrap">
      <table className="mk-table">
        <thead>
          <tr>
            {head.map((h) => (
              <th key={h} scope="col">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={i}>
              {row.map((cell, j) => (
                <td key={j}>{cell}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  ) : (
    <Empty>{empty || "لا توجد سجلات مطابقة."}</Empty>
  );
}
export function Pager({
  total,
  offset,
  onChange,
}: {
  total: number;
  offset: number;
  onChange: (n: number) => void;
}) {
  return (
    <div className="mka-pager">
      <span>
        {total
          ? `${offset + 1}–${Math.min(offset + 25, total)} من ${total}`
          : "0 سجل"}
      </span>
      <button
        className="mk-textlink"
        disabled={!offset}
        onClick={() => onChange(Math.max(0, offset - 25))}
      >
        السابق
      </button>
      <button
        className="mk-textlink"
        disabled={offset + 25 >= total}
        onClick={() => onChange(offset + 25)}
      >
        التالي
      </button>
    </div>
  );
}
export function Info({ items }: { items: [string, ReactNode][] }) {
  return (
    <dl className="mka-info">
      {items.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value ?? "—"}</dd>
        </div>
      ))}
    </dl>
  );
}
export function Filter({
  onChange,
  statuses: options = [],
}: {
  onChange: (q: string, status: string) => void;
  statuses?: [string, string][];
}) {
  return (
    <form
      className="mka-filter"
      onSubmit={(e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        onChange(String(f.get("q") || ""), String(f.get("status") || ""));
      }}
    >
      <label className="mk-label">
        بحث
        <input
          className="mk-input"
          type="search"
          name="q"
          maxLength={120}
          placeholder="اسم الشركة، العميل أو المرجع"
        />
      </label>
      {options.length > 0 && (
        <label className="mk-label">
          الحالة
          <select className="mk-input" name="status">
            <option value="">الكل</option>
            {options.map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        </label>
      )}
      <button className="mk-button secondary">تطبيق البحث</button>
    </form>
  );
}
export { date };
