"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";
import MakthScene from "./MakthScene";
import { useScrollStory } from "./useScrollStory";

type Stage = 0 | 1 | 2 | 3;
type IconName =
  | "report"
  | "assign"
  | "tool"
  | "check"
  | "arrow"
  | "camera"
  | "shield"
  | "pause"
  | "play"
  | "menu"
  | "close"
  | "plus";

function Icon({ name }: { name: IconName }) {
  const paths: Record<IconName, ReactNode> = {
    report: (
      <>
        <path d="M7 3h10a2 2 0 0 1 2 2v16l-4-2-3 2-3-2-4 2V5a2 2 0 0 1 2-2Z" />
        <path d="M9 8h6M9 12h4" />
      </>
    ),
    assign: (
      <>
        <circle cx="8" cy="7" r="3" />
        <path d="M2 20v-2a6 6 0 0 1 12 0v2M15 10h7m-3-3 3 3-3 3" />
      </>
    ),
    tool: (
      <path d="m14 6 4 4 3-3a6 6 0 0 1-8 7l-7 7a2.8 2.8 0 0 1-4-4l7-7a6 6 0 0 1 7-8l-2 4Z" />
    ),
    check: (
      <>
        <path d="M12 2 21 6v6c0 5-9 10-9 10S3 17 3 12V6l9-4Z" />
        <path d="m8 12 3 3 5-6" />
      </>
    ),
    arrow: <path d="M20 12H4m6-6-6 6 6 6" />,
    camera: (
      <>
        <path d="M8 5 6 8H3v12h18V8h-3l-2-3H8Z" />
        <circle cx="12" cy="13" r="4" />
      </>
    ),
    shield: (
      <>
        <rect x="4" y="9" width="16" height="12" rx="3" />
        <path d="M8 9V6a4 4 0 0 1 8 0v3m-4 5v3" />
      </>
    ),
    pause: <path d="M8 5v14M16 5v14" />,
    play: <path d="m8 4 12 8-12 8V4Z" />,
    menu: <path d="M4 6h16M4 12h16M4 18h16" />,
    close: <path d="m6 6 12 12M6 18 18 6" />,
    plus: <path d="M12 5v14M5 12h14" />,
  };
  return (
    <svg
      width="24"
      height="24"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {paths[name]}
    </svg>
  );
}

function Brand() {
  return (
    <Link
      href="/landing"
      className="mkl-brand"
      aria-label="مكث، الصفحة الرئيسية"
    >
      <img src="/brand/makth-symbol.svg" alt="" width="35" height="35" />
      <span>
        مكث<span className="mkl-brand-en">MAKTH</span>
      </span>
    </Link>
  );
}

const stages: {
  title: string;
  role: string;
  icon: IconName;
  description: string;
  status: string;
}[] = [
  {
    title: "رفع البلاغ",
    role: "المبلّغ",
    icon: "report",
    description:
      "الموقع والتصنيف ووصف العطل. يبدأ الفريق بتفاصيل واضحة من أول بلاغ.",
    status: "بلاغ جديد",
  },
  {
    title: "إسناد المهمة",
    role: "الإدارة",
    icon: "assign",
    description:
      "تراجع الإدارة البلاغ وتحوّله للفني المختص، ليصبح لكل مهمة مسؤول محدد.",
    status: "أُسند للفني",
  },
  {
    title: "توثيق الإنجاز",
    role: "الفني",
    icon: "tool",
    description:
      "يستلم الفني المهمة، ويحدّث حالتها ويوثّق العمل بصور قبل الإصلاح وبعده.",
    status: "تم توثيق الإصلاح",
  },
  {
    title: "مراجعة وإغلاق",
    role: "المراجع",
    icon: "check",
    description:
      "تراجع الإدارة النتيجة والصور، وتعتمد الإنجاز أو تعيد البلاغ للمتابعة.",
    status: "تمت المراجعة",
  },
];
const faqs = [
  [
    "كيف يبدأ بلاغ الصيانة؟",
    "يدخل المبلّغ إلى التطبيق، ويحدد الموقع والتصنيف ويكتب تفاصيل العطل، ثم يرسل البلاغ لمتابعته.",
  ],
  [
    "من يستلم البلاغ وينفّذ العمل؟",
    "تراجع الإدارة البلاغ وتسنده إلى الفني المختص. يستلم الفني المهمة ويوثّق العمل، ثم تعود النتيجة للمراجعة.",
  ],
  [
    "هل يعمل مكث على الجوال؟",
    "نعم، تفتح واجهات التطبيق من المتصفح على الجوال والكمبيوتر؛ يستطيع الفريق متابعة البلاغات بحسب صلاحياته.",
  ],
  [
    "كيف أصل إلى إدارة مكث؟",
    "من رابط دخول الإدارة في أعلى الصفحة. حساب إدارة مكث مستقل عن دخول فريق الصيانة داخل التطبيق.",
  ],
];

function MaintenanceStory({ reducedMotion }: { reducedMotion: boolean }) {
  const { storyRef, visualRef, progress, stage, jumpToStage } =
    useScrollStory(reducedMotion);
  return (
    <div
      ref={storyRef}
      id="maintenance-story"
      className="mkl-scroll-story"
      data-progress={progress.toFixed(4)}
      role="region"
      aria-label="رحلة البلاغ مع التمرير"
    >
      {stages.map((item, index) => (
        <span
          key={item.title}
          id={`mkl-story-step-${index}`}
          className="mkl-story-marker"
          aria-hidden="true"
          style={{
            top: `calc(${(index / 3) * 100}% - ${(index / 3) * 100}svh)`,
          }}
        />
      ))}
      <div ref={visualRef} className="mkl-scroll-visual">
        <div className="mkl-scroll-stage">
          <div className="mkl-hero-stage" data-stage={stage}>
            <MakthScene
              stage={stage}
              progress={reducedMotion ? stage : progress}
            />
          </div>
          <div className="mkl-story-topline">
            <span className="mkl-experience-label">
              <span /> رحلة بلاغ الغرفة ٢٠٤
            </span>
            <span className="mkl-story-playhead" aria-hidden="true">
              0{stage + 1} / 04
            </span>
          </div>
          <div className="mkl-story-caption" aria-live="polite">
            {stages.map((item, index) => {
              const distance = progress - index;
              // Keep an explanation legible even when the playhead stops between steps.
              const opacity = Number(stage === index);
              return (
                <div
                  key={item.title}
                  className="mkl-story-panel"
                  aria-hidden={stage !== index}
                  style={{
                    opacity,
                    transform: `translateY(${reducedMotion ? 0 : distance * -12}px)`,
                  }}
                >
                  <div className="mkl-scroll-kicker">
                    <span className="mkl-scroll-number">0{index + 1}</span>
                    <span className="mkl-scroll-role">{item.role}</span>
                  </div>
                  <h2>{item.title}</h2>
                  <p>{item.description}</p>
                  <span className="mkl-story-status">
                    <span className={`mkl-status-light stage-${index}`} />
                    {item.status}
                  </span>
                </div>
              );
            })}
          </div>
          <div className="mkl-story-bottom">
            <nav className="mkl-story-track" aria-label="مراحل رحلة البلاغ">
              {stages.map((item, index) => (
                <button
                  key={item.title}
                  type="button"
                  aria-current={stage === index ? "step" : undefined}
                  onClick={() => jumpToStage(index as Stage)}
                >
                  <span className="mkl-story-track-fill" aria-hidden="true">
                    <span
                      style={{
                        transform: `scaleX(${Math.min(1, Math.max(0, (progress / 3) * 4 - index))})`,
                      }}
                    />
                  </span>
                  <Icon name={item.icon} />
                  <span>{item.title}</span>
                </button>
              ))}
            </nav>
            <div className="mkl-story-bottom-row">
              <p className="mkl-scroll-hint">
                <span aria-hidden="true">↓</span> مرّر لتحرّك المشهد
              </p>
              <a className="mkl-story-skip" href="#features">
                تجاوز العرض <Icon name="arrow" />
              </a>
            </div>
          </div>
        </div>
      </div>
      <noscript>
        <ol className="mkl-story-fallback">
          {stages.map((item) => (
            <li key={item.title}>
              <h2>{item.title}</h2>
              <p>{item.description}</p>
            </li>
          ))}
        </ol>
      </noscript>
    </div>
  );
}

export default function LandingExperience() {
  const [reducedMotion, setReducedMotion] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuButton = useRef<HTMLButtonElement>(null);
  const [months, setMonths] = useState(6);

  useEffect(() => {
    const preference = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setReducedMotion(preference.matches);
    update();
    preference.addEventListener("change", update);
    return () => preference.removeEventListener("change", update);
  }, []);

  return (
    <div
      className="mkl"
      dir="rtl"
      data-paused={reducedMotion}
      data-type="software"
      data-radius="soft"
    >
      <a className="mkl-skip" href="#mkl-main">
        انتقل إلى المحتوى
      </a>
      <header
        className="mkl-header"
        onKeyDown={(event) => {
          if (event.key === "Escape" && menuOpen) {
            setMenuOpen(false);
            menuButton.current?.focus();
          }
        }}
      >
        <div className="mkl-wrap wrap mkl-header-row">
          <Brand />
          <button
            ref={menuButton}
            type="button"
            className="mkl-menu-button"
            aria-label={menuOpen ? "إغلاق القائمة" : "فتح القائمة"}
            aria-expanded={menuOpen}
            aria-controls="mkl-navigation"
            onClick={() => setMenuOpen(!menuOpen)}
          >
            <Icon name={menuOpen ? "close" : "menu"} />
          </button>
          <nav
            id="mkl-navigation"
            className={`mkl-navigation ${menuOpen ? "is-open" : ""}`}
            aria-label="التنقل الرئيسي"
          >
            <a href="#maintenance-story" onClick={() => setMenuOpen(false)}>
              رحلة البلاغ
            </a>
            <a href="#features" onClick={() => setMenuOpen(false)}>
              مزايا مكث
            </a>
            <a href="#subscriptions" onClick={() => setMenuOpen(false)}>
              الاشتراكات
            </a>
            <Link href="/workspace" className="mkl-admin-link">
              دخول الإدارة <Icon name="shield" />
            </Link>
            <a href="/" className="mkl-button mkl-button-small">
              افتح التطبيق <Icon name="arrow" />
            </a>
          </nav>
        </div>
      </header>
      <main id="mkl-main">
        <section className="mkl-hero" aria-labelledby="mkl-title" data-enter>
          <div className="mkl-wrap wrap">
            <div className="mkl-hero-head">
              <div className="mkl-enter mkl-enter-first">
                <span className="mkl-eyebrow">
                  <span className="mkl-line" /> إدارة صيانة الفنادق في ٤ مراحل
                </span>
                <h1 id="mkl-title">
                  صيانة فندقك،
                  <br />
                  <span>من البلاغ إلى الإنجاز.</span>
                </h1>
              </div>
              <div className="mkl-hero-intro mkl-enter mkl-enter-second">
                <p>
                  ارفع البلاغ، وجّهه للفني، ووثّق العمل بالصور. مكث يجمع الفريق
                  والمراجعة في رحلة واحدة واضحة.
                </p>
                <div className="mkl-actions">
                  <a className="mkl-button" href="/">
                    افتح التطبيق <Icon name="arrow" />
                  </a>
                  <a className="mkl-text-link" href="#maintenance-story">
                    شاهد رحلة البلاغ <span aria-hidden="true">↙</span>
                  </a>
                </div>
              </div>
            </div>
          </div>
          <MaintenanceStory reducedMotion={reducedMotion} />
        </section>

        <section
          className="mkl-features"
          id="features"
          aria-labelledby="features-title"
        >
          <div className="mkl-wrap wrap">
            <div className="mkl-section-heading">
              <div>
                <span className="mkl-eyebrow">تفاصيل تساعد فريقك في العمل</span>
                <h2 id="features-title">
                  المهمة واضحة،
                  <br />
                  <span>من كل زاوية.</span>
                </h2>
              </div>
              <p>
                معلومات البلاغ، صور التنفيذ، وتنبيهات الفريق؛ كلّها مرتبطة بالعمل
                الذي يحتاج المتابعة.
              </p>
            </div>
            <div className="mkl-feature-grid">
              <a className="mkl-feature-card" href="#mkl-story-step-2">
                <div
                  className="mkl-feature-art mkl-art-camera"
                  aria-hidden="true"
                >
                  <div className="mkl-camera-object">
                    <span />
                    <Icon name="camera" />
                  </div>
                  <div className="mkl-photo-chip">
                    <Icon name="check" />
                  </div>
                </div>
                <span className="mkl-feature-index">01 / التوثيق</span>
                <h3>
                  الصور توضّح الإنجاز <Icon name="arrow" />
                </h3>
                <p>صور قبل الإصلاح وبعده تساعد الإدارة على مراجعة النتيجة.</p>
                <span className="mkl-feature-link">جرّب توثيق الإنجاز</span>
              </a>
              <a className="mkl-feature-card" href="#mkl-story-step-1">
                <div
                  className="mkl-feature-art mkl-art-routing"
                  aria-hidden="true"
                >
                  <div className="mkl-routing-line" />
                  <span className="mkl-routing-node n1">
                    <Icon name="report" />
                  </span>
                  <span className="mkl-routing-node n2">
                    <Icon name="assign" />
                  </span>
                  <span className="mkl-routing-node n3">
                    <Icon name="tool" />
                  </span>
                  <span className="mkl-routing-node n4">
                    <Icon name="check" />
                  </span>
                </div>
                <span className="mkl-feature-index">02 / المسؤولية</span>
                <h3>
                  كل مهمة تصل لصاحبها <Icon name="arrow" />
                </h3>
                <p>
                  إسناد واستلام وحالات واضحة، ليعرف الفريق ما الذي يحتاجه
                  البلاغ.
                </p>
                <span className="mkl-feature-link">جرّب إسناد المهمة</span>
              </a>
              <a className="mkl-feature-card" href="#mkl-story-step-3">
                <div
                  className="mkl-feature-art mkl-art-review"
                  aria-hidden="true"
                >
                  <div className="mkl-review-sheet">
                    <i />
                    <i />
                    <i />
                    <span>
                      <Icon name="check" />
                    </span>
                  </div>
                  <div className="mkl-review-seal">
                    <Icon name="check" />
                  </div>
                </div>
                <span className="mkl-feature-index">03 / المراجعة</span>
                <h3>
                  إغلاق بعد المراجعة <Icon name="arrow" />
                </h3>
                <p>
                  اعتماد الإنجاز أو إعادة البلاغ للمتابعة من الإدارة المسؤولة.
                </p>
                <span className="mkl-feature-link">شاهد مراجعة البلاغ</span>
              </a>
            </div>
          </div>
        </section>

        <section
          className="mkl-subscriptions"
          id="subscriptions"
          aria-labelledby="subscriptions-title"
        >
          <div className="mkl-wrap wrap mkl-subscription-grid">
            <div>
              <span className="mkl-eyebrow">حساب الشركة والاشتراك</span>
              <h2 id="subscriptions-title">
                اختر المدة
                <br />
                <span>المناسبة لعملك.</span>
              </h2>
              <p>
                ثلاث مدد للاشتراك. تُعرض الأسعار والباقات المتاحة داخل حساب
                الشركة قبل إعداد الدفع.
              </p>
              <Link href="/workspace" className="mkl-text-link">
                افتح حساب الشركة <Icon name="arrow" />
              </Link>
            </div>
            <div
              className="mkl-duration-card"
              data-visual="subscription-duration"
            >
              <div className="mkl-duration-head">
                <img
                  src="/brand/makth-symbol.svg"
                  alt=""
                  width="31"
                  height="31"
                />
                <span>اشتراكات مكث</span>
                <Icon name="shield" />
              </div>
              <div
                className="mkl-duration-options"
                aria-label="اختيار مدة الاشتراك"
              >
                {[3, 6, 12].map((value) => (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={months === value}
                    onClick={() => setMonths(value)}
                  >
                    {value === 3
                      ? "ربع سنوي"
                      : value === 6
                        ? "نصف سنوي"
                        : "سنوي"}
                  </button>
                ))}
              </div>
              <div className="mkl-duration-number" key={months}>
                <strong>
                  {months === 3 ? "٣" : months === 6 ? "٦" : "١٢"}
                </strong>
                <span>{months === 12 ? "شهرًا" : "أشهر"}</span>
              </div>
              <div className="mkl-duration-periods" aria-hidden="true">
                {Array.from({ length: 12 }, (_, index) => (
                  <span
                    key={index}
                    className={index < months ? "is-active" : ""}
                  />
                ))}
              </div>
              <div className="mkl-duration-note">
                <Icon name="check" />
                <span>تظهر قيمة الاشتراك ودوريته قبل الموافقة على الدفع.</span>
              </div>
            </div>
          </div>
        </section>

        <section className="mkl-faq" aria-labelledby="faq-title">
          <div className="mkl-wrap wrap mkl-faq-grid">
            <div>
              <span className="mkl-eyebrow">قبل أن تبدأ</span>
              <h2 id="faq-title">أسئلة عن مكث.</h2>
              <p>رحلة الصيانة وصلاحيات الفريق، بخطوات واضحة.</p>
            </div>
            <div className="mkl-faq-list">
              {faqs.map(([question, answer]) => (
                <details key={question} open>
                  <summary>
                    {question}
                    <Icon name="plus" />
                  </summary>
                  <p>{answer}</p>
                </details>
              ))}
            </div>
          </div>
        </section>
      </main>
      <footer className="mkl-footer closing" aria-labelledby="close-title">
        <div className="mkl-close">
          <div className="mkl-wrap wrap mkl-close-row">
            <div>
              <span className="mkl-eyebrow">مكث لإدارة صيانة الفنادق</span>
              <h2 id="close-title">
                ابدأ ببلاغ.
                <br />
                <span>وتابع كل خطوة.</span>
              </h2>
            </div>
            <a className="mkl-button mkl-button-light" href="/">
              افتح التطبيق <Icon name="arrow" />
            </a>
          </div>
        </div>
        <div className="mkl-wrap wrap mkl-footer-content">
          <div className="mkl-footer-row">
            <Brand />
            <p>إدارة الصيانة، من البلاغ إلى الإنجاز.</p>
            <nav aria-label="روابط التذييل">
              <a href="#maintenance-story">رحلة البلاغ</a>
              <Link href="/workspace">دخول الإدارة</Link>
            </nav>
          </div>
          <div className="mkl-footer-bottom">
            <span>مكث © {new Date().getFullYear()}</span>
            <span>مصمّم للعمل من الجوال والكمبيوتر</span>
          </div>
        </div>
      </footer>
    </div>
  );
}
