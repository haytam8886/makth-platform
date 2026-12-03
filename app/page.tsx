import Link from "next/link";
export default function Home() {
  return (
    <div className="mk">
      <div className="mk-wrap">
        <header className="mk-head">
          <Link href="/" className="mk-logo">
            <img src="/brand/makth-symbol.svg" alt="" />
            مكث
          </Link>
          <nav className="mk-nav" aria-label="التنقل الرئيسي">
            <a className="desktop" href="#operations">
              التشغيل
            </a>
            <a className="desktop" href="#subscriptions">
              الاشتراكات
            </a>
            <Link href="/account">تسجيل الدخول</Link>
            <Link href="/account?mode=register" className="mk-button">
              أنشئ شركتك
            </Link>
          </nav>
        </header>
        <main id="main">
          <section className="mk-hero">
            <div className="mk-enter">
              <span className="mk-eyebrow">منصة تشغيل الفنادق</span>
              <h1>
                فندقك يعمل بهدوء.
                <br />
                وكل طلب يأخذ طريقه.
              </h1>
              <p>
                مكث تجمع بلاغات الصيانة وطلبات النزلاء وفريق العمل. من رمز
                الغرفة إلى إنجاز المهمة ومراجعتها، تعرف شركتك ما يحتاج الانتباه.
              </p>
              <div className="mk-actions">
                <Link className="mk-button" href="/account?mode=register">
                  أنشئ حساب شركتك
                </Link>
                <a className="mk-button secondary" href="#operations">
                  تعرّف على الرحلة ←
                </a>
              </div>
              <p className="mk-note">
                14 يومًا للتجربة بعد الموافقة وإعداد وسيلة الدفع.
              </p>
            </div>
            <div className="mk-flow mk-enter">
              <div className="mk-flow-head">
                <strong>من الطلب إلى الاطمئنان</strong>
                <span>رحلة التشغيل في مكث</span>
              </div>
              <ol>
                {[
                  [
                    "الطلب يبدأ من الغرفة",
                    "النزيل يمسح الرمز، أو الموظف يرفع البلاغ.",
                  ],
                  ["يصل إلى الفريق المعني", "صيانة، نظافة، ضيافة أو استقبال."],
                  [
                    "الفريق يستلم وينجز",
                    "إسناد واضح، متابعة الحالة وصور العمل.",
                  ],
                  [
                    "تراجع الإدارة النتيجة",
                    "إنجاز موثق، وإعادة فتح عند الحاجة.",
                  ],
                ].map(([a, b], i) => (
                  <li key={a}>
                    <span className="mk-step">{i + 1}</span>
                    <div>
                      <b>{a}</b>
                      <small>{b}</small>
                    </div>
                  </li>
                ))}
              </ol>
            </div>
          </section>
          <section id="operations" className="mk-band">
            <span className="mk-eyebrow">تشغيل منظّم لكل شركة</span>
            <h2>فريق واحد. مسؤوليات واضحة.</h2>
            <div className="mk-grid">
              {[
                [
                  "الصيانة",
                  "يرفع الموظف أو النزيل البلاغ، يستلمه الفني، ثم يوثق العمل بالصور وتراجعه الإدارة.",
                ],
                [
                  "طلبات النزلاء",
                  "رابط خاص لكل غرفة، وأقسام للنظافة والضيافة والاستقبال. يتابع النزيل طلبه برابط مستقل.",
                ],
                [
                  "إدارة الشركة",
                  "فنادق وغرف متعددة وفريق بصلاحيات محددة. يدخل الموظف من رابط شركته برمز شخصي.",
                ],
              ].map(([a, b]) => (
                <article className="mk-feature" key={a}>
                  <h3>{a}</h3>
                  <p>{b}</p>
                </article>
              ))}
            </div>
          </section>
          <section id="subscriptions" className="mk-band">
            <span className="mk-eyebrow">اشتراك يناسب مدة عملك</span>
            <h2>اختر 3 أو 6 أو 12 شهرًا.</h2>
            <div className="mk-grid">
              {[3, 6, 12].map((months) => (
                <article className="mk-feature" key={months}>
                  <h3>
                    {months === 12
                      ? "اشتراك سنوي"
                      : months === 6
                        ? "اشتراك نصف سنوي"
                        : "اشتراك ربع سنوي"}
                  </h3>
                  <p>
                    تجديد تلقائي كل {months} أشهر. تظهر الأسعار والحدود المعتمدة
                    قبل إعداد الاشتراك، ويمكنك إيقاف التجديد من حسابك.
                  </p>
                </article>
              ))}
            </div>
            <div className="mk-actions" style={{ marginTop: 32 }}>
              <Link href="/account?mode=register" className="mk-button">
                ابدأ بطلب إنشاء شركة
              </Link>
              <span className="mk-note">
                التشغيل يبدأ بعد موافقة إدارة مكث وإعداد الدفع.
              </span>
            </div>
          </section>
        </main>
        <footer className="mk-footer">
          مكث — الصيانة وطلبات النزلاء في مكان واحد.
        </footer>
      </div>
    </div>
  );
}
