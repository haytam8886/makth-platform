"use client";

import {
  Children,
  memo,
  cloneElement,
  isValidElement,
  useId,
  type ReactElement,
  type ReactNode,
} from "react";
import { transitionAt } from "./story-motion";

type ScenePosterProps = {
  stage: 0 | 1 | 2 | 3;
  progress?: number;
  frozen?: boolean;
};

function smoothstep(from: number, to: number, value: number) {
  const t = Math.min(1, Math.max(0, (value - from) / (to - from)));
  return t * t * (3 - 2 * t);
}

function Fragments({
  children,
  amount,
}: {
  children: ReactNode;
  amount: number;
}) {
  return Children.map(children, (child, index) => {
    if (!isValidElement(child)) return child;
    const element = child as ReactElement<{ children?: ReactNode }>;
    const contents =
      element.type === "g"
        ? cloneElement(
            element,
            {},
            <Fragments amount={amount * 0.65}>
              {element.props.children}
            </Fragments>,
          )
        : element;
    return (
      <g
        transform={`translate(${(index % 2 ? 1 : -1) * amount * (7 + (index % 3) * 3)} ${((index % 3) - 1) * amount * 12})`}
      >
        {contents}
      </g>
    );
  });
}

/** The immediate fallback uses the same scale, perspective and materials in every step. */
function ScenePoster({ stage, progress = stage }: ScenePosterProps) {
  const id = useId().replace(/:/g, "");
  const green = `url(#${id}-green)`;
  const brass = `url(#${id}-brass)`;
  const p = Math.min(3, Math.max(0, progress));
  const approved = smoothstep(2.65, 2.9, p);
  const handoff = transitionAt(p);
  const solid = Math.max(handoff.outgoing, handoff.incoming);
  const split = Math.sin((p - Math.floor(p)) * Math.PI) ** 2;
  const ancillaryPose = (index: number) => ({
    opacity:
      index === handoff.from
        ? handoff.outgoing
        : index === handoff.to
          ? handoff.incoming
          : 0,
    transform: `translate(${(p - index) * -12} 0)`,
  });

  return (
    <svg
      viewBox="0 0 720 620"
      fill="none"
      aria-hidden="true"
      style={{ display: "block", width: "100%", height: "100%" }}
    >
      <defs>
        <linearGradient id={`${id}-green`} x1="0" y1="0" x2="1" y2="1">
          <stop stopColor="#41735d" />
          <stop offset="1" stopColor="#24523f" />
        </linearGradient>
        <linearGradient id={`${id}-brass`} x1="0" y1="0" x2="1" y2="1">
          <stop stopColor="#d1b182" />
          <stop offset="1" stopColor="#a48153" />
        </linearGradient>
      </defs>

      <ellipse cx="363" cy="495" rx="255" ry="25" fill="#1b443216" />
      <path d="m84 432 378-53 177 91v13l-378 55-177-91Z" fill="#244e3e" />
      <path d="m84 432 378-53 177 91-378 55Z" fill="#f3f1e7" />
      <path d="m92 432 370-50 165 86-366 53Z" fill="#faf8f0" />

      {/* A thin portrait work order remains fixed on the left throughout the journey. */}
      <g transform="matrix(.94 .15 0 1 174 139)" opacity={solid}>
        <Fragments amount={split * 0.3}>
          <rect x="8" y="4" width="184" height="258" rx="14" fill="#d5d9ca" />
          <rect width="184" height="258" rx="14" fill="#fffdf5" />
          <path
            d="M14 .5h156a13.5 13.5 0 0 1 13.5 13.5v230a13.5 13.5 0 0 1-13.5 13.5H14A13.5 13.5 0 0 1 .5 244V14A13.5 13.5 0 0 1 14 .5Z"
            stroke="#e1e5d7"
          />
          <rect x="61" y="-8" width="62" height="20" rx="5" fill={brass} />
          <rect x="23" y="38" width="49" height="9" rx="4.5" fill="#b9cab1" />
          <rect x="23" y="64" width="136" height="14" rx="4" fill={green} />
          <path
            d="M23 105h136M23 129h113M23 153h123"
            stroke="#c5cebc"
            strokeWidth="5"
            strokeLinecap="round"
          />
          <rect x="23" y="184" width="61" height="38" rx="7" fill="#e9eee1" />
          <path
            d="M34 210v-12l9 6 9-9 13 15"
            stroke="#8eaa88"
            strokeWidth="3"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <g opacity={approved}>
            <circle cx="138" cy="207" r="24" fill={green} />
            <path
              d="m126 207 8 8 16-18"
              stroke="#fffdf5"
              strokeWidth="5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </g>
          <path
            d="M104 194h55m-55 17h40"
            stroke="#c5cebc"
            strokeWidth="5"
            strokeLinecap="round"
            opacity={1 - approved}
          />
        </Fragments>
      </g>

      {/* Every ancillary object occupies the right-hand bay, with the same facing. */}
      <g {...ancillaryPose(0)}>
        <Fragments amount={smoothstep(0.025, 0.68, Math.abs(p - 0))}>
          <g transform="matrix(.94 .15 0 1 432 171)">
            <path d="M10 235V67a62 62 0 0 1 124 0v168Z" fill="#d4dacb" />
            <path d="M0 232V62a62 62 0 0 1 124 0v170Z" fill="#eeeee2" />
            <path d="M13 232V64a49 49 0 0 1 98 0v168Z" fill={green} />
            <path
              d="M17 231V65a45 45 0 0 1 90 0"
              stroke="#57836a"
              strokeWidth="3"
            />
            <rect x="39" y="59" width="47" height="15" rx="3" fill={brass} />
            <path
              d="M86 147h15"
              stroke="#caaa7c"
              strokeWidth="5"
              strokeLinecap="round"
            />
          </g>
          <ellipse cx="459" cy="437" rx="47" ry="12" fill="#224b3112" />
          <path
            d="M420 428c0-8 17-15 39-15s39 7 39 15v8c0 8-17 15-39 15s-39-7-39-15Z"
            fill="#98744c"
          />
          <ellipse cx="459" cy="427" rx="39" ry="13" fill={brass} />
          <path d="M425 425a34 34 0 0 1 68 0c-17 13-51 13-68 0Z" fill={brass} />
          <path
            d="M459 385v9"
            stroke="#b18c59"
            strokeWidth="6"
            strokeLinecap="round"
          />
          <ellipse cx="459" cy="382" rx="9" ry="4" fill="#d0b181" />
        </Fragments>
      </g>

      <g {...ancillaryPose(1)}>
        <Fragments amount={smoothstep(0.025, 0.68, Math.abs(p - 1))}>
          <g transform="matrix(.94 .15 0 1 427 211)">
            <rect x="8" y="5" width="150" height="206" rx="14" fill="#1e4434" />
            <rect width="150" height="206" rx="14" fill={green} />
            <path
              d="M15 2h120a13 13 0 0 1 13 13"
              stroke="#60876b"
              strokeWidth="3"
              strokeLinecap="round"
            />
            <rect x="49" y="-9" width="52" height="19" rx="5" fill={brass} />
            <circle cx="75" cy="65" r="23" fill="#f4f2e7" />
            <path
              d="M34 129c0-26 18-43 41-43s41 17 41 43v7H34Z"
              fill="#f4f2e7"
            />
            <path
              d="M39 164h72m-55 17h38"
              stroke="#c2d2b8"
              strokeWidth="5"
              strokeLinecap="round"
            />
          </g>
        </Fragments>
      </g>

      <g {...ancillaryPose(2)}>
        <Fragments amount={smoothstep(0.025, 0.68, Math.abs(p - 2))}>
          <g transform="matrix(.94 .15 0 1 408 267)">
            <rect
              x="10"
              y="5"
              width="186"
              height="139"
              rx="17"
              fill="#204733"
            />
            <rect width="186" height="139" rx="17" fill={green} />
            <path
              d="M20 2h147a17 17 0 0 1 17 17"
              stroke="#63896c"
              strokeWidth="3"
              strokeLinecap="round"
            />
            <rect x="48" y="-19" width="73" height="22" rx="7" fill="#2b5943" />
            <rect x="137" y="22" width="27" height="13" rx="4" fill="#eaeedf" />
            <circle cx="91" cy="76" r="43" fill="#936f48" />
            <circle cx="86" cy="71" r="43" fill={brass} />
            <circle cx="86" cy="71" r="32" fill="#173d30" />
            <circle cx="79" cy="63" r="24" fill="#245b47" />
            <path
              d="M66 53a19 19 0 0 1 24-7"
              stroke="#7d9a7e"
              strokeWidth="4"
              strokeLinecap="round"
            />
          </g>
        </Fragments>
      </g>

      <g {...ancillaryPose(3)}>
        <Fragments amount={smoothstep(0.025, 0.68, Math.abs(p - 3))}>
          <ellipse cx="493" cy="420" rx="59" ry="18" fill="#244c3312" />
          <path
            d="M437 401c0-11 25-20 56-20s56 9 56 20v15c0 11-25 20-56 20s-56-9-56-20Z"
            fill="#98744c"
          />
          <ellipse cx="493" cy="400" rx="56" ry="20" fill={brass} />
          <path d="M481 312h24l5 78c-10 6-24 6-34 0Z" fill={brass} />
          <path
            d="M457 306v-23a36 36 0 0 1 72 0v23c-20 14-52 14-72 0Z"
            fill="#214c39"
          />
          <path
            d="M455 301v-23a36 36 0 0 1 72 0v23c-20 14-52 14-72 0Z"
            fill={green}
          />
          <path
            d="M463 274a28 28 0 0 1 24-23"
            stroke="#638a6c"
            strokeWidth="3"
            strokeLinecap="round"
          />
          <ellipse cx="491" cy="302" rx="36" ry="11" fill="#295841" />
        </Fragments>
      </g>

      <g opacity={handoff.particles}>
        {Array.from({ length: 200 }, (_, index) => {
          const point = (station: number) => {
            const u = (index * 0.61803398875) % 1,
              v = (index * 0.41421356237) % 1;
            if (index < 110) return [174 + u * 173, 139 + u * 28 + v * 258];
            if (station === 0) return [432 + u * 116, 182 + u * 18 + v * 224];
            if (station === 1) return [427 + u * 141, 211 + u * 22 + v * 206];
            if (station === 2) return [408 + u * 175, 267 + u * 28 + v * 139];
            if (index % 3 === 0)
              return [
                493 + Math.cos(u * Math.PI * 2) * 56,
                400 + Math.sin(u * Math.PI * 2) * 20,
              ];
            if (index % 3 === 1) return [481 + u * 24, 312 + v * 78];
            return [455 + u * 72, 250 + v * 52];
          };
          const a = point(handoff.from),
            b = point(handoff.to),
            t = handoff.morph;
          const arc = Math.sin(t * Math.PI),
            angle = index * 2.399963 + t * 3;
          return (
            <circle
              key={index}
              cx={a[0] * (1 - t) + b[0] * t + Math.cos(angle) * arc * 23}
              cy={
                a[1] * (1 - t) +
                b[1] * t -
                arc * 34 +
                Math.sin(angle) * arc * 15
              }
              r={1.1 + (index % 4) * 0.3}
              fill={
                index % 9 === 0
                  ? "#b48b59"
                  : index % 3 === 0
                    ? "#275843"
                    : "#91b09c"
              }
            />
          );
        })}
      </g>
    </svg>
  );
}

export default memo(
  ScenePoster,
  (previous, next) =>
    Boolean(previous.frozen && next.frozen) ||
    (previous.stage === next.stage &&
      previous.progress === next.progress &&
      previous.frozen === next.frozen),
);
