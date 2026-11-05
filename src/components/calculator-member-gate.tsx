"use client";

import type { ReactNode } from "react";
import { useLanguage } from "./language-provider";

export default function CalculatorMemberGate({ locked, children }: { locked: boolean; children: ReactNode }) {
  const { t } = useLanguage();
  return <div className={`calculator-member-gate${locked ? " is-locked" : ""}`}>
    {children}
    {locked && <a className="calculator-member-unlock" href="/login?next=%2Fprint-estimate" aria-label={t("สมัครสมาชิกก่อน")} title={t("สมัครสมาชิกก่อน")}><span className="calculator-member-tooltip">{t("สมัครสมาชิกก่อน")}</span></a>}
  </div>;
}
