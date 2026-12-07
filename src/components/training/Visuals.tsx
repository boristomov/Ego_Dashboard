/**
 * The training manual's pictures: diagrams and mock-ups of the station screens,
 * drawn inline so they work offline, scale on a phone and speak both languages.
 * Screen wording matches the station UI (ThothAI_FRONTEND).
 */
import { useId, type ReactNode } from "react";
import type { Lang, TrainingProject, Visual } from "../../lib/training/types";
import { ruleLines } from "../../lib/training/projects";

const C = {
  bg: "#0b0d12",
  panel: "#12151c",
  panel2: "#181c26",
  border: "#262b3a",
  text: "#e2e8f0",
  muted: "#8a93a8",
  dim: "#5b6480",
  accent: "#a855f7",
  accentSoft: "#c084fc",
  cyan: "#06b6d4",
  ok: "#22c55e",
  warn: "#eab308",
  err: "#ef4444",
  skin: "#d9a77c",
  skinDark: "#b98657",
};

type Ctx = { lang: Lang; L: (en: string, zh: string) => string };

export function TrainingVisual({ visual, lang, project }: { visual: Visual; lang: Lang; project?: TrainingProject }) {
  const L = (en: string, zh: string) => (lang === "zh" ? zh : en);
  const ctx: Ctx = { lang, L };
  const p = visual.params || {};
  const num = (k: string, d: number) => (typeof p[k] === "number" ? (p[k] as number) : d);
  switch (visual.id) {
    case "station":
      return <Station {...ctx} />;
    case "data-path":
      return <DataPath {...ctx} />;
    case "keypad":
      return <Keypad {...ctx} />;
    case "end-shift":
      return <EndShift {...ctx} />;
    case "calibration":
      return <Calibration {...ctx} />;
    case "task-card":
      return <TaskCard {...ctx} />;
    case "hands-gate":
      return <HandsGate {...ctx} />;
    case "gesture":
      return <Gesture {...ctx} />;
    case "mic-check":
      return <MicCheck {...ctx} />;
    case "countdown":
      return <Countdown {...ctx} />;
    case "guardrail":
      return <Guardrail {...ctx} />;
    case "head-motion":
      return <HeadMotion {...ctx} />;
    case "narration":
      return <Narration {...ctx} />;
    case "audio-off":
      return <AudioOff {...ctx} audio={String(p.audio || "off")} narration={String(p.narration || "post")} />;
    case "stop-cancel":
      return <StopCancel {...ctx} />;
    case "processing":
      return <Processing {...ctx} />;
    case "take-report":
      return <TakeReport {...ctx} />;
    case "feedback":
      return <Feedback {...ctx} />;
    case "upload":
      return <Upload {...ctx} />;
    case "privacy":
      return <Privacy {...ctx} />;
    case "light":
      // Recording basics: no project's limits, just the light to aim for.
      return <Light {...ctx} min={typeof p.min === "number" ? p.min : null} max={typeof p.max === "number" ? p.max : null} />;
    case "take-shape":
      return <TakeShape {...ctx} />;
    case "report-chain":
      return <ReportChain {...ctx} />;
    case "rule-length":
      return <RuleLength {...ctx} min={typeof p.min === "number" ? p.min : null} max={typeof p.max === "number" ? p.max : null} />;
    case "rule-hands":
      return <Donut {...ctx} pct={num("pct", 75)} good title={L("hands in view", "双手在画面内")} sub={L("of the time you work", "的工作时间")} />;
    case "rule-motion":
      return <Donut {...ctx} pct={num("pct", 15)} good={false} title={L("fast head turns", "快速转头")} sub={L("most of the take: > 100°/s", "整段最多：> 100°/秒")} />;
    case "rule-brightness":
      return <Light {...ctx} min={num("min", 40)} max={num("max", 225)} />;
    case "rule-frames":
      return <RuleFrames {...ctx} drop={typeof p.drop === "number" ? p.drop : null} gap={typeof p.gap === "number" ? p.gap : null} />;
    case "rule-breaks":
      return <RuleBreaks {...ctx} min={num("min", 15)} />;
    case "rule-card":
      return <RuleCard {...ctx} project={project} />;
    case "quality-lean":
      return <QualityLean {...ctx} />;
    case "quality-dark":
      return <QualityDark {...ctx} />;
    case "quality-mess":
      return <QualityMess {...ctx} />;
    case "quality-people":
      return <QualityPeople {...ctx} />;
    case "variety-prev":
      return <VarietyPrev {...ctx} />;
    case "variety-compare":
      return <VarietyCompare {...ctx} />;
    case "variety-axes":
      return <VarietyAxes {...ctx} />;
    default:
      return null;
  }
}

// ---------------------------------------------------------------------------
// Building blocks
// ---------------------------------------------------------------------------

function Svg({ h = 300, children, label }: { h?: number; children: ReactNode; label: string }) {
  return (
    <svg viewBox={`0 0 560 ${h}`} role="img" aria-label={label} className="h-auto w-full select-none" style={{ fontFamily: "Inter, 'Noto Sans SC', 'PingFang SC', sans-serif" }}>
      <rect x="0" y="0" width="560" height={h} rx="14" fill={C.bg} />
      {children}
    </svg>
  );
}

function Txt({
  x,
  y,
  children,
  size = 14,
  color = C.text,
  anchor = "middle",
  weight = 500,
  mono = false,
}: {
  x: number;
  y: number;
  children: ReactNode;
  size?: number;
  color?: string;
  anchor?: "start" | "middle" | "end";
  weight?: number;
  mono?: boolean;
}) {
  return (
    <text
      x={x}
      y={y}
      fontSize={size}
      fill={color}
      textAnchor={anchor}
      fontWeight={weight}
      dominantBaseline="middle"
      style={mono ? { fontFamily: "'JetBrains Mono', ui-monospace, monospace" } : undefined}
    >
      {children}
    </text>
  );
}

function Box({ x, y, w, h, stroke = C.border, fill = C.panel, r = 10, dash }: { x: number; y: number; w: number; h: number; stroke?: string; fill?: string; r?: number; dash?: string }) {
  return <rect x={x} y={y} width={w} height={h} rx={r} fill={fill} stroke={stroke} strokeWidth={1.5} strokeDasharray={dash} />;
}

function Arrow({ x1, y1, x2, y2, color = C.muted, w = 2 }: { x1: number; y1: number; x2: number; y2: number; color?: string; w?: number }) {
  const a = Math.atan2(y2 - y1, x2 - x1);
  const hx = x2 - 9 * Math.cos(a - 0.45);
  const hy = y2 - 9 * Math.sin(a - 0.45);
  const kx = x2 - 9 * Math.cos(a + 0.45);
  const ky = y2 - 9 * Math.sin(a + 0.45);
  return (
    <g stroke={color} strokeWidth={w} fill="none" strokeLinecap="round">
      <line x1={x1} y1={y1} x2={x2} y2={y2} />
      <polyline points={`${hx},${hy} ${x2},${y2} ${kx},${ky}`} />
    </g>
  );
}

function Pill({ x, y, text, color, w, filled = false, size = 12 }: { x: number; y: number; text: string; color: string; w: number; filled?: boolean; size?: number }) {
  return (
    <g>
      <rect x={x - w / 2} y={y - 12} width={w} height={24} rx={12} fill={filled ? color : `${color}22`} stroke={color} strokeWidth={1.2} />
      <Txt x={x} y={y + 1} size={size} color={filled ? "#0b0d12" : color} weight={700}>
        {text}
      </Txt>
    </g>
  );
}

function Check({ x, y, ok, r = 13 }: { x: number; y: number; ok: boolean; r?: number }) {
  const c = ok ? C.ok : C.err;
  return (
    <g>
      <circle cx={x} cy={y} r={r} fill={`${c}26`} stroke={c} strokeWidth={1.6} />
      {ok ? (
        <polyline points={`${x - r * 0.45},${y} ${x - r * 0.1},${y + r * 0.38} ${x + r * 0.5},${y - r * 0.4}`} fill="none" stroke={c} strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" />
      ) : (
        <g stroke={c} strokeWidth={2.4} strokeLinecap="round">
          <line x1={x - r * 0.4} y1={y - r * 0.4} x2={x + r * 0.4} y2={y + r * 0.4} />
          <line x1={x + r * 0.4} y1={y - r * 0.4} x2={x - r * 0.4} y2={y + r * 0.4} />
        </g>
      )}
    </g>
  );
}

/** A hand from the wearer's view: palm, then thumb, index, middle, ring, little finger. */
function Hand({ x, y, s = 1, up = [true, true, true, true, true], color = C.skin, mirror = false, rotate = 0 }: { x: number; y: number; s?: number; up?: boolean[]; color?: string; mirror?: boolean; rotate?: number }) {
  const fingers = [
    { dx: 6, len: 30 },
    { dx: 15, len: 34 },
    { dx: 24, len: 30 },
    { dx: 33, len: 24 },
  ];
  return (
    <g transform={`translate(${x} ${y}) rotate(${rotate}) scale(${mirror ? -s : s} ${s}) translate(-22 -10)`}>
      {fingers.map((f, i) => (
        <rect key={i} x={f.dx - 4} y={up[i + 1] ? -f.len + 6 : -2} width={8} height={up[i + 1] ? f.len : 10} rx={4} fill={color} stroke={C.skinDark} strokeWidth={0.8} />
      ))}
      {up[0] && (
        <rect x={-4} y={4} width={10} height={30} rx={5} fill={color} stroke={C.skinDark} strokeWidth={0.8} transform="rotate(-32 1 32)" />
      )}
      <rect x={0} y={0} width={42} height={40} rx={12} fill={color} stroke={C.skinDark} strokeWidth={0.8} />
      {!up[0] && (
        <rect x={4} y={16} width={22} height={10} rx={5} fill={color} stroke={C.skinDark} strokeWidth={0.8} />
      )}
    </g>
  );
}

/** The glasses' view: a 16:9 picture with a soft scene behind. */
function View({ x, y, w, h, children, frame = C.border }: { x: number; y: number; w: number; h: number; children?: ReactNode; frame?: string }) {
  return (
    <g>
      <rect x={x} y={y} width={w} height={h} rx={8} fill="#1a1f2b" stroke={frame} strokeWidth={2} />
      <rect x={x + w * 0.08} y={y + h * 0.62} width={w * 0.84} height={h * 0.3} rx={4} fill="#232a38" />
      <circle cx={x + w * 0.28} cy={y + h * 0.72} r={h * 0.07} fill="#2c3445" />
      <rect x={x + w * 0.58} y={y + h * 0.66} width={w * 0.16} height={h * 0.12} rx={3} fill="#2c3445" />
      {children}
    </g>
  );
}

function GreenBox({ x, y, w, h, color = C.ok }: { x: number; y: number; w: number; h: number; color?: string }) {
  return <rect x={x + w * 0.15} y={y + h * 0.15} width={w * 0.7} height={h * 0.7} rx={6} fill="none" stroke={color} strokeWidth={2.2} strokeDasharray="7 5" />;
}

// ---------------------------------------------------------------------------
// The station
// ---------------------------------------------------------------------------

function Station({ L }: Ctx) {
  const part = (x: number, y: number, w: number, title: string, sub: string, color: string) => (
    <g>
      <Box x={x} y={y} w={w} h={46} stroke={`${color}aa`} />
      <circle cx={x + 14} cy={y + 23} r={5} fill={color} />
      <Txt x={x + 26} y={y + 16} anchor="start" size={13} weight={600}>
        {title}
      </Txt>
      <Txt x={x + 26} y={y + 33} anchor="start" size={11} color={C.muted}>
        {sub}
      </Txt>
    </g>
  );
  return (
    <Svg h={330} label={L("The parts of a station", "工作站的部件")}>
      {/* wearer */}
      <circle cx={120} cy={92} r={38} fill="#2a3040" stroke={C.border} strokeWidth={2} />
      <rect x={95} y={80} width={50} height={14} rx={6} fill="#0f1118" stroke={C.cyan} strokeWidth={1.5} />
      <rect x={106} y={50} width={28} height={14} rx={4} fill={C.panel2} stroke={C.accent} strokeWidth={1.8} />
      <circle cx={113} cy={57} r={3.5} fill={C.accent} />
      <circle cx={127} cy={57} r={3.5} fill={C.accent} />
      <path d="M60 230 Q60 150 120 140 Q180 150 180 230 Z" fill="#2a3040" stroke={C.border} strokeWidth={2} />
      <rect x={108} y={150} width={7} height={18} rx={3} fill={C.warn} />
      <rect x={146} y={170} width={44} height={56} rx={6} fill={C.panel2} stroke={C.ok} strokeWidth={1.8} />
      <Txt x={168} y={198} size={10} color={C.ok} weight={700}>
        {L("back", "背屏")}
      </Txt>
      <rect x={90} y={260} width={60} height={20} rx={6} fill={C.panel2} stroke={C.muted} strokeWidth={1.5} />
      <Txt x={120} y={271} size={10} color={C.muted}>
        {L("pedal", "踏板")}
      </Txt>
      {/* labels */}
      {part(240, 22, 300, L("Camera · ZED X Mini", "摄像头 · ZED X Mini"), L("on the head mount, stereo 1080p60", "头戴支架上，双目 1080p60"), C.accent)}
      {part(240, 74, 300, L("Glasses · XREAL", "眼镜 · XREAL"), L("your main screen", "你的主屏幕"), C.cyan)}
      {part(240, 126, 300, L("Back screen", "背屏"), L("login and status, faces outward", "登录和状态，朝外"), C.ok)}
      {part(240, 178, 145, L("ZED box", "ZED 盒子"), L("records, uploads", "录制、上传"), C.accentSoft)}
      {part(395, 178, 145, L("LattePanda", "LattePanda"), L("screens, mic, Wi-Fi", "屏幕、麦克风、Wi-Fi"), C.cyan)}
      <line x1={385} y1={201} x2={395} y2={201} stroke={C.muted} strokeWidth={3} />
      <Txt x={390} y={236} size={10} color={C.muted}>
        {L("rig cable", "rig 线")}
      </Txt>
      {part(240, 250, 145, L("Microphone", "麦克风"), L("close to your mouth", "靠近嘴边"), C.warn)}
      {part(395, 250, 145, L("Battery 98 Wh", "电池 98 Wh"), L("powers both boxes", "给两个盒子供电"), C.err)}
      <line x1={190} y1={57} x2={238} y2={45} stroke={C.dim} strokeWidth={1} strokeDasharray="3 3" />
      <line x1={150} y1={87} x2={238} y2={97} stroke={C.dim} strokeWidth={1} strokeDasharray="3 3" />
      <line x1={190} y1={190} x2={238} y2={150} stroke={C.dim} strokeWidth={1} strokeDasharray="3 3" />
    </Svg>
  );
}

function DataPath({ L }: Ctx) {
  const steps = [
    { t: L("Camera", "摄像头"), s: L("records", "拍摄"), c: C.accent },
    { t: L("ZED box", "ZED 盒子"), s: L("saves to disk", "存到硬盘"), c: C.accentSoft },
    { t: L("LattePanda", "LattePanda"), s: L("encodes", "编码"), c: C.cyan },
    { t: L("Upload", "上传"), s: L("over Wi-Fi", "通过 Wi-Fi"), c: C.ok },
    { t: L("Cloud", "云端"), s: L("egodash", "egodash"), c: C.warn },
  ];
  return (
    <Svg h={210} label={L("Where a take goes", "一段录制的去向")}>
      {steps.map((st, i) => {
        const x = 16 + i * 108;
        return (
          <g key={i}>
            <Box x={x} y={50} w={92} h={70} stroke={`${st.c}aa`} />
            <circle cx={x + 46} cy={72} r={9} fill={`${st.c}33`} stroke={st.c} strokeWidth={1.5} />
            <Txt x={x + 46} y={96} size={13} weight={600}>
              {st.t}
            </Txt>
            <Txt x={x + 46} y={111} size={11} color={C.muted}>
              {st.s}
            </Txt>
            {i < steps.length - 1 && <Arrow x1={x + 94} y1={85} x2={x + 106} y2={85} />}
          </g>
        );
      })}
      <rect x={232} y={138} width={312} height={52} rx={10} fill={`${C.warn}14`} stroke={`${C.warn}88`} strokeDasharray="5 4" />
      <Txt x={388} y={156} size={12} color={C.warn} weight={600}>
        {L("“Still processing — keep the station on”", "“仍在处理——请保持设备开机”")}
      </Txt>
      <Txt x={388} y={176} size={11} color={C.muted}>
        {L("until encoding and upload finish", "直到编码和上传完成")}
      </Txt>
      <Txt x={110} y={164} size={11} color={C.muted}>
        {L("rig cable joins the boxes", "rig 线连接两个盒子")}
      </Txt>
    </Svg>
  );
}

function Keypad({ L }: Ctx) {
  const keys = ["1", "2", "3", "4", "5", "6", "7", "8", "9", L("Clear", "清除"), "0", "⌫"];
  return (
    <Svg h={330} label={L("Back screen keypad", "背屏键盘")}>
      <rect x={150} y={14} width={260} height={302} rx={18} fill="#05060a" stroke={C.border} strokeWidth={3} />
      <Txt x={280} y={42} size={15} weight={700}>
        {L("Station 2", "工作站 2")}
      </Txt>
      <Txt x={280} y={64} size={12} color={C.muted}>
        {L("Enter your staff code to start", "输入员工码开始")}
      </Txt>
      {[0, 1, 2, 3].map((i) => (
        <circle key={i} cx={244 + i * 24} cy={88} r={7} fill={i < 2 ? C.accent : "none"} stroke={C.accent} strokeWidth={1.8} />
      ))}
      {keys.map((k, i) => {
        const cx = 210 + (i % 3) * 70;
        const cy = 128 + Math.floor(i / 3) * 46;
        return (
          <g key={i}>
            <rect x={cx - 30} y={cy - 18} width={60} height={36} rx={9} fill={C.panel2} stroke={C.border} />
            <Txt x={cx} y={cy + 1} size={k.length > 1 ? 12 : 17} weight={600}>
              {k}
            </Txt>
          </g>
        );
      })}
      <Txt x={80} y={150} size={12} color={C.muted}>
        {L("4 digits:", "4 位数字：")}
      </Txt>
      <Txt x={80} y={170} size={12} color={C.muted}>
        {L("sends itself", "自动提交")}
      </Txt>
      <Txt x={485} y={150} size={12} color={C.muted}>
        {L("staff ID", "员工编号")}
      </Txt>
      <Txt x={485} y={172} size={15} color={C.cyan} weight={700} mono>
        MY-001
      </Txt>
    </Svg>
  );
}

function EndShift({ L }: Ctx) {
  return (
    <Svg h={220} label={L("Ending a shift", "结束当班")}>
      <Txt x={140} y={28} size={13} color={C.muted}>
        {L("Back screen", "背屏")}
      </Txt>
      <Box x={40} y={46} w={200} h={70} stroke={`${C.err}aa`} fill={`${C.err}14`} r={14} />
      <Txt x={140} y={81} size={15} color="#fecaca" weight={700}>
        {L("Hold to end shift", "长按结束当班")}
      </Txt>
      <circle cx={140} cy={160} r={26} fill="none" stroke={C.border} strokeWidth={6} />
      <circle cx={140} cy={160} r={26} fill="none" stroke={C.err} strokeWidth={6} strokeDasharray="163" strokeDashoffset="55" transform="rotate(-90 140 160)" strokeLinecap="round" />
      <Txt x={140} y={161} size={13} weight={700}>
        1.5 s
      </Txt>
      <Txt x={420} y={28} size={13} color={C.muted}>
        {L("Glasses", "眼镜")}
      </Txt>
      <Box x={320} y={46} w={200} h={40} r={10} />
      <Txt x={420} y={67} size={14} weight={600}>
        {L("End shift", "结束当班")}
      </Txt>
      <Arrow x1={420} y1={92} x2={420} y2={112} />
      <Box x={320} y={118} w={200} h={40} r={10} stroke={`${C.warn}aa`} fill={`${C.warn}14`} />
      <Txt x={420} y={139} size={13} color={C.warn} weight={600}>
        {L("Click again to end shift", "再按一次结束当班")}
      </Txt>
      <Txt x={420} y={180} size={12} color={C.muted}>
        {L("2 presses within 4 s", "4 秒内按两次")}
      </Txt>
      <Txt x={280} y={204} size={12} color={C.dim}>
        {L("Not possible while a take is recording", "录制中不能结束当班")}
      </Txt>
    </Svg>
  );
}

function Calibration({ L }: Ctx) {
  const shots = [
    { t: L("Brightest area", "最亮的区域"), fill: "#5b5640", glow: "#f5e6a8" },
    { t: L("Typical working area", "常用工作区域"), fill: "#2f3646", glow: "#9aa7c2" },
    { t: L("Darkest area", "最暗的区域"), fill: "#141821", glow: "#3a4255" },
  ];
  return (
    <Svg h={250} label={L("Three calibration captures", "三次校准采样")}>
      {shots.map((s, i) => {
        const x = 20 + i * 178;
        return (
          <g key={i}>
            <Pill x={x + 80} y={26} w={124} text={L(`Step ${i + 1} of 3`, `第 ${i + 1} 步，共 3 步`)} color={C.accentSoft} />
            <rect x={x} y={46} width={160} height={110} rx={8} fill={s.fill} stroke={C.border} strokeWidth={2} />
            <circle cx={x + 80} cy={95} r={26} fill={s.glow} opacity={0.35} />
            <g stroke={C.text} strokeWidth={1.5} opacity={0.8}>
              <line x1={x + 70} y1={101} x2={x + 90} y2={101} />
              <line x1={x + 80} y1={91} x2={x + 80} y2={111} />
            </g>
            <Txt x={x + 80} y={176} size={13} weight={600}>
              {s.t}
            </Txt>
            <rect x={x + 22} y={194} width={116} height={30} rx={15} fill={`${C.err}22`} stroke={C.err} />
            <Txt x={x + 80} y={210} size={12} color="#fecaca" weight={700}>
              {L("● Capture", "● 采样")}
            </Txt>
          </g>
        );
      })}
      <Txt x={280} y={240} size={11} color={C.muted}>
        {L("Hold still, then press the pedal (or hold the gesture 2 s)", "保持不动，然后踩踏板（或保持手势 2 秒）")}
      </Txt>
    </Svg>
  );
}

function TaskCard({ L }: Ctx) {
  return (
    <Svg h={300} label={L("Task card in the glasses", "眼镜里的任务卡片")}>
      <Box x={30} y={18} w={350} h={266} r={14} />
      <Txt x={50} y={44} anchor="start" size={11} color={C.muted}>
        {L("PROJECT", "项目")}
      </Txt>
      <Txt x={50} y={64} anchor="start" size={14} weight={600}>
        {L("🔒 Wirestock MY", "🔒 Wirestock MY")}
      </Txt>
      <Txt x={50} y={84} anchor="start" size={11} color={C.muted}>
        {L("Set by Data operations · Wirestock", "由数据运营设置 · Wirestock")}
      </Txt>
      <line x1={46} y1={100} x2={364} y2={100} stroke={C.border} />
      <Txt x={50} y={122} anchor="start" size={17} weight={700}>
        {L("Washing Dishes", "洗碗")}
      </Txt>
      <Pill x={318} y={122} w={88} text={L("🔒 Assigned", "🔒 已分配")} color={C.cyan} />
      <Txt x={50} y={154} anchor="start" size={12} color={C.accentSoft} weight={600}>
        {L("▾ Steps · 4", "▾ 步骤 · 4")}
      </Txt>
      {[L("1  Show the dirty dishes", "1  展示待洗的碗碟"), L("2  Wash each item", "2  逐件清洗"), L("3  Rinse and rack them", "3  冲洗并放到架上"), L("4  Show the clean result", "4  展示洗好的结果")].map((s, i) => (
        <Txt key={i} x={66} y={176 + i * 20} anchor="start" size={12} color={C.text}>
          {s}
        </Txt>
      ))}
      <Txt x={50} y={262} anchor="start" size={12} color={C.warn} weight={600}>
        {L("▸ Watch out for · 2", "▸ 注意事项 · 2")}
      </Txt>
      <Box x={404} y={60} w={140} h={110} r={12} stroke={`${C.warn}88`} fill={`${C.warn}10`} />
      <Txt x={474} y={86} size={12} color={C.muted}>
        {L("Practice?", "练习？")}
      </Txt>
      <Txt x={474} y={114} size={20} color={C.warn} weight={800} mono>
        TEST
      </Txt>
      <Txt x={474} y={144} size={11} color={C.muted}>
        {L("only this task", "只用这个任务")}
      </Txt>
    </Svg>
  );
}

function HandsGate({ L }: Ctx) {
  return (
    <Svg h={300} label={L("Both hands in the green box", "双手放进绿色框")}>
      <View x={40} y={20} w={300} h={170}>
        <GreenBox x={40} y={20} w={300} h={170} />
        <Hand x={150} y={118} s={0.85} rotate={-12} />
        <Hand x={232} y={118} s={0.85} mirror rotate={12} />
      </View>
      <Check x={370} y={60} ok />
      <Txt x={390} y={60} anchor="start" size={13} weight={600}>
        {L("Both hands centered", "双手已居中")}
      </Txt>
      <Txt x={390} y={80} anchor="start" size={12} color={C.muted}>
        {L("— ready to start", "——可以开始")}
      </Txt>
      <Txt x={370} y={130} anchor="start" size={12} color={C.muted}>
        {L("Green box = inner 70%", "绿色框 = 中间 70%")}
      </Txt>
      <Txt x={370} y={150} anchor="start" size={12} color={C.muted}>
        {L("of the picture", "的画面")}
      </Txt>
      <rect x={40} y={212} width={300} height={40} rx={20} fill={`${C.err}22`} stroke={C.err} />
      <Txt x={190} y={233} size={14} color="#fecaca" weight={700}>
        {L("● Press Pedal to Start recording", "● 踩下踏板开始录制")}
      </Txt>
      <Txt x={190} y={274} size={11} color={C.muted}>
        {L("foot pedal / B · Esc to exit", "脚踏板 / B · Esc 退出")}
      </Txt>
    </Svg>
  );
}

function Gesture({ L }: Ctx) {
  return (
    <Svg h={270} label={L("The 🤟 gesture held for 2 seconds", "保持 🤟 手势 2 秒")}>
      <circle cx={150} cy={135} r={92} fill="none" stroke={C.border} strokeWidth={10} />
      <circle cx={150} cy={135} r={92} fill="none" stroke={C.ok} strokeWidth={10} strokeDasharray="578" strokeDashoffset="190" transform="rotate(-90 150 135)" strokeLinecap="round" />
      <Hand x={150} y={150} s={1.6} up={[true, true, false, false, true]} />
      <Txt x={360} y={56} anchor="start" size={15} weight={700}>
        {L("Thumb, index, little finger out", "伸出拇指、食指、小指")}
      </Txt>
      <Txt x={360} y={80} anchor="start" size={13} color={C.muted}>
        {L("middle and ring folded", "弯起中指和无名指")}
      </Txt>
      <Pill x={420} y={124} w={120} text={L("Hold 2s…", "保持 2 秒…")} color={C.ok} />
      <Txt x={360} y={166} anchor="start" size={13} color={C.muted}>
        {L("= one press of the pedal", "= 踩一下踏板")}
      </Txt>
      <Txt x={360} y={190} anchor="start" size={13} color={C.muted}>
        {L("either hand, any angle", "左右手均可，任意角度")}
      </Txt>
      <Txt x={360} y={226} anchor="start" size={12} color={C.accentSoft}>
        {L("Interaction: ✋ Hand gesture", "交互方式：✋ 手势")}
      </Txt>
    </Svg>
  );
}

function MicCheck({ L }: Ctx) {
  const x0 = 60;
  const x1 = 500;
  const pos = (db: number) => x0 + ((db + 60) / 60) * (x1 - x0);
  return (
    <Svg h={230} label={L("Mic check", "麦克风检查")}>
      <Txt x={280} y={30} size={13} color={C.muted}>
        {L("Say out loud, at your normal voice:", "用正常音量大声说：")}
      </Txt>
      <rect x={70} y={46} width={420} height={44} rx={12} fill={C.panel2} stroke={C.border} />
      <Txt x={280} y={69} size={14} weight={600}>
        Testing, one, two, three. This is my recording.
      </Txt>
      <rect x={x0} y={122} width={x1 - x0} height={20} rx={10} fill={C.panel2} stroke={C.border} />
      <rect x={pos(-32)} y={122} width={pos(-10) - pos(-32)} height={20} rx={6} fill={`${C.ok}55`} stroke={C.ok} />
      <rect x={x0} y={122} width={pos(-20) - x0} height={20} rx={10} fill={`${C.cyan}66`} />
      {[-60, -40, -32, -20, -10, 0].map((db) => (
        <Txt key={db} x={pos(db)} y={160} size={11} color={db === -32 || db === -10 ? C.ok : C.dim}>
          {db} dB
        </Txt>
      ))}
      <Txt x={(pos(-32) + pos(-10)) / 2} y={108} size={12} color={C.ok} weight={700}>
        {L("good", "合适")}
      </Txt>
      <Check x={170} y={196} ok />
      <Txt x={190} y={196} anchor="start" size={13} weight={600}>
        {L("Loud and clear", "清晰响亮")}
      </Txt>
      <Txt x={340} y={196} anchor="start" size={12} color={C.muted}>
        {L("valid 10 min · 4 s", "10 分钟内有效 · 4 秒")}
      </Txt>
    </Svg>
  );
}

function Countdown({ L }: Ctx) {
  const st = [
    { t: L("Frame both hands", "双手入框"), c: C.ok },
    { t: L("Warming up", "预热"), c: C.cyan },
    { t: "3 · 2 · 1", c: C.warn },
    { t: L("“Recording started”", "“Recording started”"), c: C.err },
  ];
  return (
    <Svg h={230} label={L("Starting a take", "开始录制")}>
      {st.map((s, i) => {
        const x = 18 + i * 134;
        return (
          <g key={i}>
            <Box x={x} y={34} w={120} h={56} stroke={`${s.c}aa`} fill={`${s.c}12`} />
            <Txt x={x + 60} y={63} size={i === 3 ? 11 : 13} color={s.c} weight={700}>
              {s.t}
            </Txt>
            {i < st.length - 1 && <Arrow x1={x + 121} y1={62} x2={x + 133} y2={62} />}
          </g>
        );
      })}
      <View x={150} y={110} w={260} h={104} frame={C.err}>
        <rect x={164} y={122} width={86} height={24} rx={12} fill={`${C.err}33`} stroke={C.err} />
        <circle cx={178} cy={134} r={5} fill={C.err} />
        <Txt x={216} y={135} size={12} color="#fecaca" weight={700} mono>
          REC 00:05
        </Txt>
      </View>
      <Txt x={80} y={162} size={11} color={C.muted}>
        {L("spoken prompts", "语音提示")}
      </Txt>
      <Txt x={80} y={178} size={11} color={C.muted}>
        {L("are in English", "为英文")}
      </Txt>
      <Txt x={485} y={162} size={11} color={C.muted}>
        {L("red frame =", "红框 =")}
      </Txt>
      <Txt x={485} y={178} size={11} color={C.muted}>
        {L("recording", "正在录制")}
      </Txt>
    </Svg>
  );
}

function Guardrail({ L }: Ctx) {
  return (
    <Svg h={290} label={L("A hand leaving the frame", "一只手离开画面")}>
      <View x={30} y={20} w={300} h={170} frame={C.warn}>
        <GreenBox x={30} y={20} w={300} h={170} color={C.warn} />
        <Hand x={140} y={120} s={0.85} rotate={-12} />
        <Hand x={318} y={110} s={0.85} mirror rotate={22} />
        <g stroke={C.warn} strokeWidth={3} fill="none" strokeLinecap="round" strokeLinejoin="round">
          <polyline points="296,92 284,104 296,116" />
          <polyline points="280,92 268,104 280,116" />
        </g>
      </View>
      <Txt x={364} y={44} anchor="start" size={13} color={C.warn} weight={700}>
        {L("Bring both hands", "把双手移回")}
      </Txt>
      <Txt x={364} y={64} anchor="start" size={13} color={C.warn} weight={700}>
        {L("toward the centre", "中间")}
      </Txt>
      <Arrow x1={454} y1={84} x2={454} y2={112} color={C.dim} />
      <Box x={362} y={118} w={184} h={86} stroke={`${C.err}aa`} fill={`${C.err}12`} />
      <Txt x={454} y={140} size={13} color="#fecaca" weight={700}>
        {L("A hand left the frame", "一只手离开了画面")}
      </Txt>
      <Txt x={454} y={162} size={12} color={C.muted}>
        {L("take stopped,", "录制已停止，")}
      </Txt>
      <Txt x={454} y={182} size={12} color={C.muted}>
        {L("and thrown away", "这一段被丢弃")}
      </Txt>
      <Txt x={180} y={214} size={12} color={C.muted}>
        {L("out of frame ~1 s, or both hands gone", "离开画面约 1 秒，或双手都不见")}
      </Txt>
      <rect x={60} y={238} width={240} height={36} rx={18} fill={`${C.err}22`} stroke={C.err} />
      <Txt x={180} y={257} size={13} color="#fecaca" weight={700}>
        {L("● Press Pedal to Restart", "● 踩下踏板重新开始")}
      </Txt>
    </Svg>
  );
}

function HeadMotion({ L }: Ctx) {
  return (
    <Svg h={260} label={L("Slow and fast head movement", "慢速和快速转头")}>
      <defs>
        <filter id="tr-blur">
          <feGaussianBlur stdDeviation="3 0" />
        </filter>
      </defs>
      {[0, 1].map((i) => {
        const x = 24 + i * 270;
        const fast = i === 1;
        return (
          <g key={i}>
            <g filter={fast ? "url(#tr-blur)" : undefined}>
              <View x={x} y={24} w={242} h={136}>
                <Hand x={x + 96} y={110} s={0.7} rotate={-10} />
                <Hand x={x + 150} y={110} s={0.7} mirror rotate={10} />
              </View>
            </g>
            <circle cx={x + 121} cy={200} r={18} fill="#2a3040" stroke={C.border} strokeWidth={2} />
            <path
              d={fast ? `M${x + 60} 196 A 70 40 0 0 1 ${x + 182} 196` : `M${x + 96} 186 A 30 18 0 0 1 ${x + 146} 186`}
              fill="none"
              stroke={fast ? C.err : C.ok}
              strokeWidth={2.5}
            />
            <Check x={x + 30} y={226} ok={!fast} r={11} />
            <Txt x={x + 48} y={226} anchor="start" size={13} weight={600} color={fast ? "#fecaca" : "#bbf7d0"}>
              {fast ? L("Quick glance: blurred", "快速扫视：模糊") : L("Slow, smooth turn: sharp", "慢慢平稳转动：清晰")}
            </Txt>
          </g>
        );
      })}
    </Svg>
  );
}

function Narration({ L }: Ctx) {
  const row = (y: number, ok: boolean) => {
    const kinds = ok ? ["do", "say", "do", "say"] : ["say", "do", "say", "do"];
    return (
      <g>
        <Check x={30} y={y + 18} ok={ok} r={12} />
        <Txt x={50} y={y + 18} anchor="start" size={12} color={C.muted}>
          {ok ? L("right", "正确") : L("wrong", "错误")}
        </Txt>
        {kinds.map((k, i) => {
          const x = 96 + i * 112;
          const say = k === "say";
          return (
            <g key={i}>
              <rect x={x} y={y} width={104} height={36} rx={8} fill={say ? `${C.accent}22` : `${C.cyan}22`} stroke={say ? C.accent : C.cyan} />
              <Txt x={x + 52} y={y + 19} size={11.5} weight={600} color={say ? C.accentSoft : C.cyan}>
                {!say ? L("✋ do", "✋ 做") : ok ? L("💬 say what you did", "💬 说做了什么") : L("💬 say what's next", "💬 预告下一步")}
              </Txt>
            </g>
          );
        })}
      </g>
    );
  };
  return (
    <Svg h={250} label={L("Act first, then say it", "先做，再说")}>
      {row(24, true)}
      <Txt x={300} y={84} size={12} color="#bbf7d0">
        “我把电源线拔了下来。” {L("— I unplugged the power cable.", "")}
      </Txt>
      {row(118, false)}
      <Txt x={300} y={178} size={12} color="#fecaca">
        “我现在要拔电源线。” {L("— Now I'm going to unplug…", "")}
      </Txt>
      <Txt x={280} y={222} size={12} color={C.muted}>
        {L("At least one full sentence every 8–10 seconds", "至少每 8 到 10 秒说一句完整的话")}
      </Txt>
    </Svg>
  );
}

function AudioOff({ L, audio, narration }: Ctx & { audio: string; narration: string }) {
  const off = audio === "off";
  const pills = [
    { t: L("Recording audio", "正在录音"), c: C.err, on: !off && narration === "live" },
    { t: L("Mic ready", "麦克风就绪"), c: C.ok, on: !off && narration !== "live" },
    { t: L("Audio off", "音频已关闭"), c: C.muted, on: off },
  ];
  return (
    <Svg h={240} label={L("Is audio on?", "音频开着吗？")}>
      <g transform="translate(70 40)">
        <rect x={20} y={0} width={44} height={80} rx={22} fill={C.panel2} stroke={off ? C.dim : C.ok} strokeWidth={2.5} />
        <path d="M0 50 Q0 104 42 104 Q84 104 84 50" fill="none" stroke={off ? C.dim : C.ok} strokeWidth={2.5} />
        <line x1={42} y1={104} x2={42} y2={128} stroke={off ? C.dim : C.ok} strokeWidth={2.5} />
        {off && <line x1={-6} y1={-6} x2={92} y2={126} stroke={C.err} strokeWidth={4} strokeLinecap="round" />}
      </g>
      {pills.map((p, i) => (
        <g key={i} opacity={p.on ? 1 : 0.35}>
          <Pill x={330} y={44 + i * 40} w={170} text={p.t} color={p.c} filled={p.on} />
        </g>
      ))}
      <Txt x={330} y={176} size={13} weight={600} color={narration === "live" ? C.accentSoft : C.cyan}>
        {narration === "live"
          ? L("Narrate live while you work", "边做边现场解说")
          : narration === "post"
            ? L("Narration is added after recording", "解说在录制后补充")
            : L("No narration", "无需解说")}
      </Txt>
      <Txt x={330} y={206} size={12} color="#fecaca">
        {L("Never say a name, either way", "无论哪种，都不能说出姓名")}
      </Txt>
    </Svg>
  );
}

function StopCancel({ L }: Ctx) {
  return (
    <Svg h={290} label={L("Stop, never Cancel", "按停止，不要取消")}>
      <View x={130} y={16} w={300} h={150} frame={C.err}>
        <rect x={144} y={28} width={96} height={24} rx={12} fill={`${C.err}33`} stroke={C.err} />
        <circle cx={158} cy={40} r={5} fill={C.err} />
        <Txt x={198} y={41} size={12} color="#fecaca" weight={700} mono>
          REC 04:12
        </Txt>
      </View>
      <rect x={40} y={190} width={230} height={44} rx={22} fill={`${C.ok}22`} stroke={C.ok} strokeWidth={2} />
      <Txt x={155} y={213} size={14} color="#bbf7d0" weight={700}>
        {L("■ Press Pedal to Stop", "■ 踩下踏板停止")}
      </Txt>
      <Check x={155} y={262} ok r={13} />
      <rect x={300} y={190} width={220} height={44} rx={22} fill={`${C.err}14`} stroke={C.err} strokeWidth={2} strokeDasharray="6 4" />
      <Txt x={410} y={213} size={14} color="#fca5a5" weight={700}>
        {L("Cancel & discard", "取消并丢弃")}
      </Txt>
      <line x1={312} y1={226} x2={508} y2={198} stroke={C.err} strokeWidth={3} strokeLinecap="round" />
      <Check x={360} y={262} ok={false} r={13} />
      <Txt x={380} y={262} anchor="start" size={12} color="#fecaca" weight={600}>
        {L("throws the take away", "会丢掉这一段")}
      </Txt>
    </Svg>
  );
}

function Processing({ L }: Ctx) {
  return (
    <Svg h={250} label={L("Still processing: keep the station on", "仍在处理：保持开机")}>
      <Txt x={30} y={24} anchor="start" size={12} color={C.muted}>
        {L("Glasses, main menu", "眼镜主菜单")}
      </Txt>
      <rect x={30} y={38} width={500} height={56} rx={12} fill={`${C.warn}18`} stroke={C.warn} />
      <Txt x={50} y={60} anchor="start" size={13} color="#fde68a" weight={700}>
        {L("Still processing the last take — keep the station switched on", "仍在处理上一段录制——请保持设备开机")}
      </Txt>
      <Txt x={50} y={80} anchor="start" size={12} color={C.muted}>
        {L("3 parts left", "还剩 3 段")}
      </Txt>
      <Txt x={30} y={118} anchor="start" size={12} color={C.muted}>
        {L("Back screen", "背屏")}
      </Txt>
      <rect x={30} y={130} width={250} height={44} rx={10} fill={C.panel2} stroke={C.border} />
      <Txt x={46} y={152} anchor="start" size={13} color={C.cyan} weight={700}>
        {L("PROCESSING · 62%", "PROCESSING · 62%")}
      </Txt>
      <g transform="translate(340 118)">
        <rect x={0} y={20} width={70} height={46} rx={8} fill={C.panel2} stroke={C.err} strokeWidth={2} />
        <rect x={70} y={34} width={8} height={18} rx={2} fill={C.err} />
        <line x1={78} y1={43} x2={120} y2={43} stroke={C.muted} strokeWidth={4} strokeLinecap="round" />
        <rect x={120} y={32} width={30} height={22} rx={4} fill={C.panel2} stroke={C.muted} strokeWidth={2} />
        <circle cx={105} cy={43} r={20} fill="none" stroke={C.err} strokeWidth={3} />
        <line x1={91} y1={29} x2={119} y2={57} stroke={C.err} strokeWidth={3} />
      </g>
      <Txt x={420} y={206} size={13} color="#fecaca" weight={700}>
        {L("Don't unplug the battery", "不要拔电池")}
      </Txt>
      <Txt x={155} y={206} size={12} color={C.muted}>
        {L("You can keep working meanwhile", "处理期间可以继续工作")}
      </Txt>
    </Svg>
  );
}

function TakeReport({ L }: Ctx) {
  const card = (x: number, ok: boolean) => {
    const c = ok ? C.ok : C.warn;
    const tiles = [
      { k: L("Avg FPS", "平均帧率"), v: ok ? "59.9" : "59.6", c: C.ok },
      { k: L("Dropped", "丢帧"), v: ok ? "0" : "12", c: ok ? C.ok : C.warn },
      { k: L("Max gap", "最大间隔"), v: ok ? "17 ms" : "214 ms", c: ok ? C.ok : C.warn },
    ];
    return (
      <g>
        <Box x={x} y={20} w={250} h={196} stroke={`${c}aa`} />
        <Txt x={x + 16} y={44} anchor="start" size={13} weight={700}>
          {L("Recording complete", "录制完成")}
        </Txt>
        <Txt x={x + 16} y={64} anchor="start" size={11} color={C.ok}>
          {L("✓ Saved to disk", "✓ 已保存")}
        </Txt>
        {tiles.map((tl, i) => (
          <g key={i}>
            <rect x={x + 12 + i * 78} y={82} width={70} height={56} rx={8} fill={C.panel2} stroke={C.border} />
            <Txt x={x + 47 + i * 78} y={100} size={10} color={C.muted}>
              {tl.k}
            </Txt>
            <Txt x={x + 47 + i * 78} y={122} size={15} color={tl.c} weight={700} mono>
              {tl.v}
            </Txt>
          </g>
        ))}
        <Pill x={x + 125} y={172} w={ok ? 70 : 220} text={ok ? "OK" : L("DEGRADED – 12 frames lost", "DEGRADED – 丢失 12 帧")} color={c} filled size={ok ? 13 : 11} />
        <Txt x={x + 125} y={202} size={11} color={C.muted}>
          {ok ? L("no frames lost", "没有丢帧") : L("tell your Lead the take time", "把录制时间告诉主管")}
        </Txt>
      </g>
    );
  };
  return (
    <Svg h={236} label={L("OK and DEGRADED takes", "OK 和 DEGRADED 录制")}>
      {card(20, true)}
      {card(290, false)}
    </Svg>
  );
}

function Feedback({ L }: Ctx) {
  return (
    <Svg h={320} label={L("A feedback note on the station", "工作站上的反馈")}>
      <Box x={80} y={14} w={400} h={292} r={16} stroke={`${C.accent}88`} />
      <Pill x={136} y={40} w={84} text={L("For you", "给你")} color={C.accentSoft} />
      <Txt x={190} y={40} anchor="start" size={13} weight={700}>
        {L("Feedback from your Lead", "来自主管的反馈")}
      </Txt>
      <Txt x={100} y={66} anchor="start" size={11} color={C.muted}>
        {L("Washing Dishes · Station 2 · at 3:12 into the take", "洗碗 · 工作站 2 · 录制第 3:12 处")}
      </Txt>
      <View x={100} y={80} w={360} h={120}>
        <Hand x={250} y={150} s={0.7} rotate={-10} />
        <ellipse cx={384} cy={134} rx={22} ry={10} fill="#cbd5e1" stroke="#94a3b8" />
        <ellipse cx={384} cy={134} rx={12} ry={5} fill="none" stroke="#94a3b8" />
        <ellipse cx={380} cy={130} rx={40} ry={28} fill="none" stroke={C.err} strokeWidth={3} />
        <Arrow x1={330} y1={100} x2={352} y2={116} color={C.err} w={3} />
      </View>
      <Txt x={100} y={222} anchor="start" size={13}>
        {L("Keep the plate inside the green box.", "盘子要保持在绿色框内。")}
      </Txt>
      <Txt x={100} y={246} anchor="start" size={11} color={C.warn}>
        {L("Tap “Got it” to start the next take.", "点“知道了”后才能开始下一段录制。")}
      </Txt>
      <rect x={340} y={262} width={120} height={34} rx={17} fill={C.accent} />
      <Txt x={400} y={280} size={14} color="#0b0d12" weight={700}>
        {L("Got it", "知道了")}
      </Txt>
    </Svg>
  );
}

function Upload({ L }: Ctx) {
  const states = [
    { t: "QUEUED", s: L("3 waiting", "3 个等待中"), c: C.warn },
    { t: "UPLOADING", s: L("in the background", "后台上传中"), c: C.cyan },
    { t: "SYNCED", s: L("nothing pending", "无待上传"), c: C.ok },
  ];
  const zones = [
    { from: 0, to: 5, c: C.err, t: L("too slow", "太慢") },
    { from: 5, to: 20, c: C.warn, t: L("slow", "较慢") },
    { from: 20, to: 40, c: C.ok, t: L("good", "良好") },
  ];
  const sx = (v: number) => 40 + (v / 40) * 480;
  return (
    <Svg h={250} label={L("Uploads and Wi-Fi", "上传与 Wi-Fi")}>
      <Txt x={30} y={22} anchor="start" size={12} color={C.muted}>
        {L("Back screen · Upload", "背屏 · 上传")}
      </Txt>
      {states.map((st, i) => (
        <g key={i}>
          <Box x={30 + i * 176} y={34} w={150} h={58} stroke={`${st.c}aa`} />
          <Txt x={105 + i * 176} y={56} size={13} color={st.c} weight={700} mono>
            {st.t}
          </Txt>
          <Txt x={105 + i * 176} y={76} size={11} color={C.muted}>
            {st.s}
          </Txt>
          {i < 2 && <Arrow x1={182 + i * 176} y1={63} x2={204 + i * 176} y2={63} />}
        </g>
      ))}
      <Txt x={30} y={128} anchor="start" size={12} color={C.muted}>
        {L("Glasses · Wi-Fi upload speed (Mbps)", "眼镜 · Wi-Fi 上传速度（Mbps）")}
      </Txt>
      {zones.map((z, i) => (
        <g key={i}>
          <rect x={sx(z.from)} y={146} width={sx(z.to) - sx(z.from)} height={22} fill={`${z.c}44`} stroke={z.c} />
          <Txt x={(sx(z.from) + sx(z.to)) / 2} y={158} size={11} color={z.c} weight={700}>
            {z.t}
          </Txt>
        </g>
      ))}
      {[0, 5, 20, 40].map((v) => (
        <Txt key={v} x={sx(v)} y={184} size={11} color={C.dim}>
          {v === 40 ? "40+" : v}
        </Txt>
      ))}
      <Txt x={280} y={220} size={12} color={C.muted}>
        {L("Offline on the dashboard ≠ lost: takes wait on the station", "后台显示离线 ≠ 丢失：录制在工作站上等待上传")}
      </Txt>
    </Svg>
  );
}

function Privacy({ L }: Ctx) {
  const items = [
    { t: L("People", "其他人"), d: <g><circle cx={0} cy={-14} r={10} fill={C.muted} /><path d="M-18 20 Q-18 -2 0 -2 Q18 -2 18 20 Z" fill={C.muted} /></g> },
    { t: L("Names", "姓名"), d: <g><rect x={-22} y={-14} width={44} height={28} rx={5} fill="none" stroke={C.muted} strokeWidth={2.5} /><line x1={-12} y1={-2} x2={12} y2={-2} stroke={C.muted} strokeWidth={2.5} /><line x1={-12} y1={6} x2={6} y2={6} stroke={C.muted} strokeWidth={2.5} /></g> },
    { t: L("Papers", "纸张"), d: <g><rect x={-14} y={-20} width={28} height={38} rx={3} fill="none" stroke={C.muted} strokeWidth={2.5} />{[-10, -2, 6].map((y) => <line key={y} x1={-8} y1={y} x2={8} y2={y} stroke={C.muted} strokeWidth={2} />)}</g> },
    { t: L("Screens", "屏幕"), d: <g><rect x={-12} y={-22} width={24} height={42} rx={5} fill="none" stroke={C.muted} strokeWidth={2.5} /><circle cx={0} cy={14} r={2} fill={C.muted} /></g> },
    { t: L("Plates", "车牌"), d: <g><rect x={-24} y={-12} width={48} height={24} rx={4} fill="none" stroke={C.muted} strokeWidth={2.5} /><Txt x={0} y={1} size={10} color={C.muted} weight={700} mono>AB 123</Txt></g> },
  ];
  return (
    <Svg h={200} label={L("Never in the picture", "画面中不能出现")}>
      {items.map((it, i) => {
        const x = 64 + i * 108;
        return (
          <g key={i}>
            <circle cx={x} cy={80} r={40} fill={C.panel} stroke={`${C.err}88`} strokeWidth={2} />
            <g transform={`translate(${x} 80)`}>{it.d}</g>
            <line x1={x - 28} y1={52} x2={x + 28} y2={108} stroke={C.err} strokeWidth={3.5} strokeLinecap="round" />
            <Txt x={x} y={140} size={13} weight={600}>
              {it.t}
            </Txt>
          </g>
        );
      })}
      <Txt x={280} y={178} size={12} color="#fecaca">
        {L("Put them away or turn them over before you start", "开始前收起来或翻过去")}
      </Txt>
    </Svg>
  );
}

function Light({ L, min, max }: Ctx & { min: number | null; max: number | null }) {
  const sx = (v: number) => 40 + (v / 255) * 480;
  return (
    <Svg h={230} label={L("Brightness", "亮度")}>
      <defs>
        <linearGradient id="tr-lum" x1="0" x2="1">
          <stop offset="0" stopColor="#000" />
          <stop offset="1" stopColor="#fff" />
        </linearGradient>
      </defs>
      <Txt x={280} y={24} size={12} color={C.muted}>
        {L("Picture brightness (0 = black, 255 = white)", "画面亮度（0 = 全黑，255 = 全白）")}
      </Txt>
      <rect x={40} y={44} width={480} height={30} rx={6} fill="url(#tr-lum)" stroke={C.border} />
      {min != null && max != null && <rect x={sx(min)} y={40} width={sx(max) - sx(min)} height={38} rx={6} fill="none" stroke={C.ok} strokeWidth={2.5} />}
      <rect x={sx(100)} y={84} width={sx(120) - sx(100)} height={10} rx={3} fill={C.cyan} />
      <Txt x={(sx(100) + sx(120)) / 2} y={106} size={11} color={C.cyan} weight={700}>
        {L("well lit 100–120", "光线充足 100–120")}
      </Txt>
      {[0, min, max, 255].map((v, i) =>
        v == null ? null : (
          <Txt key={i} x={sx(v)} y={i === 1 || i === 2 ? 126 : 92} size={11} color={i === 1 || i === 2 ? C.ok : C.dim} weight={i === 1 || i === 2 ? 700 : 500}>
            {v}
          </Txt>
        ),
      )}
      {[
        { x: 60, fill: "#101318", t: L("dark corner", "昏暗角落"), ok: false },
        { x: 220, fill: "#5a6274", t: L("even light", "光线均匀"), ok: true },
        { x: 380, fill: "#e9e4d4", t: L("facing a window", "正对窗户"), ok: false },
      ].map((s, i) => (
        <g key={i}>
          <rect x={s.x} y={146} width={120} height={50} rx={8} fill={s.fill} stroke={C.border} />
          <Check x={s.x + 14} y={160} ok={s.ok} r={9} />
          <Txt x={s.x + 60} y={212} size={12} color={s.ok ? "#bbf7d0" : "#fecaca"} weight={600}>
            {s.t}
          </Txt>
        </g>
      ))}
    </Svg>
  );
}

function TakeShape({ L }: Ctx) {
  const parts = [
    { t: L("Show the start", "展示开始状态"), w: 110, c: C.cyan },
    { t: L("Do the whole task", "完整做完任务"), w: 250, c: C.accent },
    { t: L("Show the result", "展示结果"), w: 110, c: C.ok },
  ];
  let x = 30;
  return (
    <Svg h={200} label={L("The shape of a take", "一段录制的结构")}>
      <circle cx={22} cy={70} r={7} fill={C.err} />
      <Txt x={22} y={46} size={11} color={C.muted}>
        REC
      </Txt>
      {parts.map((p, i) => {
        const el = (
          <g key={i}>
            <rect x={x} y={52} width={p.w - 6} height={36} rx={8} fill={`${p.c}26`} stroke={p.c} />
            <Txt x={x + (p.w - 6) / 2} y={71} size={12} weight={600} color={p.c === C.accent ? C.accentSoft : p.c}>
              {p.t}
            </Txt>
          </g>
        );
        x += p.w;
        return el;
      })}
      <rect x={x + 2} y={60} width={20} height={20} rx={3} fill={C.ok} />
      <Txt x={x + 12} y={46} size={11} color={C.muted}>
        {L("Stop", "停止")}
      </Txt>
      <Txt x={280} y={120} size={12} color={C.muted}>
        {L("No long idle time · no repeats to fill time · one task per take", "不要长时间空闲 · 不要重复凑时间 · 一段一个任务")}
      </Txt>
      <Txt x={280} y={160} size={12} color={C.accentSoft}>
        {L("Your project sets how long a take may be", "录制时长由你的项目规定")}
      </Txt>
    </Svg>
  );
}

function ReportChain({ L }: Ctx) {
  const who = [
    { t: L("You", "你"), s: L("straight away", "立即"), c: C.cyan },
    { t: L("Your Lead", "主管"), s: L("site supervisor", "现场负责人"), c: C.accent },
    { t: L("Remote technician", "远程技术员"), s: L("same day", "当天"), c: C.ok },
  ];
  return (
    <Svg h={220} label={L("Who to tell", "该告诉谁")}>
      {who.map((w, i) => (
        <g key={i}>
          <Box x={24 + i * 182} y={24} w={150} h={64} stroke={`${w.c}aa`} />
          <Txt x={99 + i * 182} y={48} size={14} weight={700}>
            {w.t}
          </Txt>
          <Txt x={99 + i * 182} y={70} size={11} color={C.muted}>
            {w.s}
          </Txt>
          {i < 2 && <Arrow x1={176 + i * 182} y1={56} x2={204 + i * 182} y2={56} />}
        </g>
      ))}
      {[
        L("Station number", "工作站编号"),
        L("Date and time", "日期和时间"),
        L("What the screens showed (photo)", "屏幕显示内容（拍照）"),
        L("Take to remove: task + time", "需要删除的录制：任务 + 时间"),
      ].map((s, i) => (
        <g key={i}>
          <rect x={40 + (i % 2) * 250} y={112 + Math.floor(i / 2) * 44} width={230} height={34} rx={8} fill={C.panel} stroke={C.border} />
          <Txt x={55 + (i % 2) * 250} y={129 + Math.floor(i / 2) * 44} anchor="start" size={12}>
            {`☐ ${s}`}
          </Txt>
        </g>
      ))}
    </Svg>
  );
}

// ---------------------------------------------------------------------------
// Project rules
// ---------------------------------------------------------------------------

function RuleLength({ L, min, max }: Ctx & { min: number | null; max: number | null }) {
  const top = Math.max(max ?? 0, (min ?? 0) * 2, 600) * 1.08;
  const sx = (s: number) => 40 + (s / top) * 480;
  const fmt = (s: number) => (s >= 60 ? L(`${Math.round(s / 6) / 10} min`, `${Math.round(s / 6) / 10} 分钟`) : L(`${s} s`, `${s} 秒`));
  const lo = min ?? 0;
  const hi = max ?? top;
  const sweet = max != null && max >= 600 && lo <= 300;
  return (
    <Svg h={190} label={L("Take length", "录制时长")}>
      <rect x={40} y={70} width={480} height={30} rx={6} fill={`${C.err}22`} stroke={`${C.err}66`} />
      <rect x={sx(lo)} y={70} width={sx(hi) - sx(lo)} height={30} rx={6} fill={`${C.ok}33`} stroke={C.ok} strokeWidth={2} />
      {sweet && <rect x={sx(300)} y={76} width={sx(600) - sx(300)} height={18} rx={4} fill={`${C.cyan}66`} />}
      {sweet && (
        <Txt x={(sx(300) + sx(600)) / 2} y={56} size={11} color={C.cyan} weight={700}>
          {L("aim 5–10 min", "尽量 5–10 分钟")}
        </Txt>
      )}
      {min != null && (
        <Txt x={sx(min)} y={118} size={12} color={C.ok} weight={700}>
          {fmt(min)}
        </Txt>
      )}
      {max != null && (
        <Txt x={sx(max)} y={118} size={12} color={C.ok} weight={700}>
          {fmt(max)}
        </Txt>
      )}
      {min != null && (
        <Txt x={(40 + sx(min)) / 2} y={140} size={11} color="#fecaca">
          {L("too short", "太短")}
        </Txt>
      )}
      {max != null && (
        <Txt x={(sx(max) + 520) / 2} y={140} size={11} color="#fecaca">
          {L("too long", "太长")}
        </Txt>
      )}
      <Txt x={280} y={170} size={12} color={C.muted}>
        {L("The REC timer in the glasses shows the length", "眼镜里的 REC 计时器显示时长")}
      </Txt>
    </Svg>
  );
}

function Donut({ L, pct, good, title, sub }: Ctx & { pct: number; good: boolean; title: string; sub: string }) {
  const r = 70;
  const c = 2 * Math.PI * r;
  const color = good ? C.ok : C.err;
  return (
    <Svg h={220} label={title}>
      <circle cx={140} cy={110} r={r} fill="none" stroke={good ? `${C.err}33` : `${C.ok}33`} strokeWidth={22} />
      <circle cx={140} cy={110} r={r} fill="none" stroke={color} strokeWidth={22} strokeDasharray={`${(pct / 100) * c} ${c}`} transform="rotate(-90 140 110)" />
      <Txt x={140} y={104} size={26} weight={800} color={color}>
        {`${good ? "≥" : "≤"} ${pct}%`}
      </Txt>
      <Txt x={140} y={130} size={11} color={C.muted}>
        {good ? L("at least", "至少") : L("at most", "最多")}
      </Txt>
      <Txt x={260} y={96} anchor="start" size={16} weight={700}>
        {title}
      </Txt>
      <Txt x={260} y={122} anchor="start" size={12} color={C.muted}>
        {sub}
      </Txt>
    </Svg>
  );
}

function RuleFrames({ L, drop, gap }: Ctx & { drop: number | null; gap: number | null }) {
  return (
    <Svg h={200} label={L("Smooth video", "流畅的视频")}>
      {Array.from({ length: 30 }).map((_, i) => {
        const missing = i === 9 || i === 21;
        return <rect key={i} x={40 + i * 16} y={40} width={12} height={40} rx={2} fill={missing ? "none" : `${C.cyan}55`} stroke={missing ? C.err : C.cyan} strokeDasharray={missing ? "3 2" : undefined} />;
      })}
      <Txt x={40 + 9 * 16 + 6} y={96} size={11} color="#fecaca">
        {L("lost", "丢失")}
      </Txt>
      {drop != null && (
        <Txt x={160} y={136} size={14} weight={700} color={C.ok}>
          {L(`≤ ${drop}% dropped per eye`, `每只眼丢帧 ≤ ${drop}%`)}
        </Txt>
      )}
      {gap != null && (
        <Txt x={410} y={136} size={14} weight={700} color={C.ok}>
          {L(`no freeze over ${gap / 1000} s`, `停顿不超过 ${gap / 1000} 秒`)}
        </Txt>
      )}
      <Txt x={280} y={176} size={12} color={C.muted}>
        {L("Mostly the station: report DEGRADED takes", "多数是工作站问题：报告 DEGRADED 的录制")}
      </Txt>
    </Svg>
  );
}

function RuleBreaks({ L, min }: Ctx & { min: number }) {
  return (
    <Svg h={190} label={L("Resets and breaks", "准备与休息")}>
      {[
        { x: 30, w: 120, k: "take" },
        { x: 150, w: 50, k: "reset" },
        { x: 200, w: 130, k: "take" },
        { x: 330, w: 110, k: "break" },
        { x: 440, w: 90, k: "take" },
      ].map((s, i) => (
        <g key={i}>
          <rect
            x={s.x}
            y={50}
            width={s.w - 4}
            height={34}
            rx={6}
            fill={s.k === "take" ? `${C.accent}33` : s.k === "reset" ? `${C.ok}22` : `${C.warn}22`}
            stroke={s.k === "take" ? C.accent : s.k === "reset" ? C.ok : C.warn}
          />
          <Txt x={s.x + (s.w - 4) / 2} y={68} size={11} weight={600} color={s.k === "take" ? C.accentSoft : s.k === "reset" ? C.ok : C.warn}>
            {s.k === "take" ? L("take", "录制") : s.k === "reset" ? L("reset", "准备") : L("break", "休息")}
          </Txt>
        </g>
      ))}
      <Txt x={176} y={104} size={11} color={C.ok}>
        {L(`< ${min} min`, `< ${min} 分钟`)}
      </Txt>
      <Txt x={384} y={104} size={11} color={C.warn}>
        {L(`> ${min} min`, `> ${min} 分钟`)}
      </Txt>
      <Txt x={280} y={150} size={12} color={C.muted}>
        {L("Keep resets short; take the agreed breaks", "准备时间要短；按约定时间休息")}
      </Txt>
    </Svg>
  );
}

function RuleCard({ L, lang, project }: Ctx & { project?: TrainingProject }) {
  const lines = project ? ruleLines(project.rules || {}) : [];
  const h = Math.max(140, 70 + Math.ceil(lines.length / 2) * 40);
  return (
    <Svg h={h} label={L("The project's rules", "项目规则")}>
      <Txt x={24} y={28} anchor="start" size={15} weight={700}>
        {project?.name || ""}
      </Txt>
      <Txt x={536} y={28} anchor="end" size={11} color={C.muted}>
        {L("every take is checked against these", "每一段都按这些规则检查")}
      </Txt>
      {lines.length === 0 && (
        <Txt x={280} y={90} size={12} color={C.muted}>
          {L("No rules set yet: follow Recording basics", "尚未设置规则：按“录制基础”执行")}
        </Txt>
      )}
      {lines.map((ln, i) => (
        <g key={i}>
          <rect x={20 + (i % 2) * 264} y={48 + Math.floor(i / 2) * 40} width={256} height={32} rx={8} fill={C.panel} stroke={C.border} />
          <circle cx={36 + (i % 2) * 264} cy={64 + Math.floor(i / 2) * 40} r={4} fill={C.accent} />
          <Txt x={48 + (i % 2) * 264} y={65 + Math.floor(i / 2) * 40} anchor="start" size={11.5}>
            {lang === "zh" ? ln.zh : ln.en}
          </Txt>
        </g>
      ))}
    </Svg>
  );
}

// ---------------------------------------------------------------------------
// Data quality: a work surface seen from the glasses
// ---------------------------------------------------------------------------

type PropKind = "plate" | "food" | "bowl" | "cup" | "cloth" | "sponge" | "crumbs" | "spill" | "box" | "stack";
type Prop = { k: PropKind; x: number; y: number; s?: number; c?: string; r?: number };
type Light = "on" | "dark" | "warm";
type Texture = "grain" | "check" | "stripe" | "plain";

/** One item on the table; (x, y) is its centre, u the scene's scale. */
function PropShape({ p, x, y, u }: { p: Prop; x: number; y: number; u: number }) {
  const s = u * (p.s || 1);
  const at = `translate(${x} ${y}) rotate(${p.r || 0}) scale(${s})`;
  switch (p.k) {
    case "plate":
    case "food":
      return (
        <g transform={at}>
          <circle r={15} fill="#e5e7eb" stroke="#9ca3af" strokeWidth={1} />
          <circle r={9.5} fill="none" stroke="#cbd5e1" strokeWidth={1} />
          {p.k === "food" && (
            <g>
              <circle cx={-3} cy={-2} r={3} fill="#b45309" />
              <circle cx={3} cy={2} r={2.4} fill="#dc2626" />
              <circle cx={1} cy={-5} r={1.6} fill="#a16207" />
              <circle cx={-5} cy={4} r={1.8} fill="#92400e" />
            </g>
          )}
        </g>
      );
    case "stack":
      return (
        <g transform={at}>
          <circle cx={3} cy={3} r={15} fill="#d1d5db" stroke="#9ca3af" strokeWidth={1} />
          <circle cx={1.5} cy={1.5} r={15} fill="#e5e7eb" stroke="#9ca3af" strokeWidth={1} />
          <circle r={15} fill="#f3f4f6" stroke="#9ca3af" strokeWidth={1} />
          <circle r={9.5} fill="none" stroke="#cbd5e1" strokeWidth={1} />
        </g>
      );
    case "bowl":
      return (
        <g transform={at}>
          <circle r={12} fill={p.c || "#bfdbfe"} stroke="#60a5fa" strokeWidth={1} />
          <circle r={7.5} fill="#93c5fd" />
        </g>
      );
    case "cup":
      return (
        <g transform={at}>
          <rect x={6} y={-2.5} width={6} height={5} rx={2} fill="#e2e8f0" stroke="#94a3b8" strokeWidth={0.8} />
          <circle r={7.5} fill="#f8fafc" stroke="#94a3b8" strokeWidth={1} />
          <circle r={5} fill={p.c || "#78350f"} />
        </g>
      );
    case "cloth":
      return <rect transform={at} x={-16} y={-12} width={32} height={24} rx={3} fill={p.c || "#2dd4bf"} stroke="#0f766e" strokeWidth={0.8} />;
    case "sponge":
      return (
        <g transform={at}>
          <rect x={-11} y={-7} width={22} height={14} rx={2} fill="#facc15" />
          <rect x={-11} y={-7} width={22} height={4.5} rx={2} fill="#16a34a" />
        </g>
      );
    case "crumbs":
      return (
        <g transform={at} fill={p.c || "#d6a35c"}>
          {[[-8, -3], [-3, 4], [2, -6], [6, 2], [10, -1], [-1, -1], [4, 7], [-6, 7], [12, 6]].map(([cx, cy], i) => (
            <circle key={i} cx={cx} cy={cy} r={i % 3 === 0 ? 2 : 1.4} />
          ))}
        </g>
      );
    case "spill":
      return <path transform={at} d="M-16 -2 C-14 -12 2 -12 8 -8 C16 -6 18 4 10 8 C4 13 -8 12 -12 6 C-18 4 -18 1 -16 -2 Z" fill="#93c5fd" opacity={0.55} />;
    case "box":
      return <rect transform={at} x={-13} y={-9} width={26} height={18} rx={2} fill={p.c || "#a78bfa"} stroke="#6d28d9" strokeWidth={0.8} />;
  }
}

/**
 * A hand reaching in from the bottom of the picture, forearm included.
 * Seen from above with the palm down, so the left hand is drawn mirrored
 * (thumb towards the middle).
 */
function ArmHand({ x, y, s = 1, left = false, rotate = 0, up, armTo }: { x: number; y: number; s?: number; left?: boolean; rotate?: number; up?: boolean[]; armTo: [number, number] }) {
  const th = (rotate * Math.PI) / 180;
  const lx = (left ? 1 : -1) * s;
  const ly = 30 * s;
  const wx = x + lx * Math.cos(th) - ly * Math.sin(th);
  const wy = y + lx * Math.sin(th) + ly * Math.cos(th);
  return (
    <g>
      <line x1={wx} y1={wy} x2={armTo[0]} y2={armTo[1]} stroke={C.skinDark} strokeWidth={26 * s} strokeLinecap="round" />
      <line x1={wx} y1={wy} x2={armTo[0]} y2={armTo[1]} stroke={C.skin} strokeWidth={24 * s} strokeLinecap="round" />
      <Hand x={x} y={y} s={s} mirror={left} rotate={rotate} up={up} />
    </g>
  );
}

/** The picture in the glasses: a table seen from above, with props, hands and the room's light. */
function Scene({
  x,
  y,
  w,
  h,
  surface = "#7c5a3d",
  texture = "grain",
  props = [],
  light = "on",
  frame = C.border,
  children,
}: {
  x: number;
  y: number;
  w: number;
  h: number;
  surface?: string;
  texture?: Texture;
  props?: Prop[];
  light?: Light;
  frame?: string;
  children?: ReactNode;
}) {
  const id = `tr-sc-${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  const u = w / 240;
  const tx = x + w * 0.05;
  const tw = w * 0.9;
  const th = h * 0.84;
  return (
    <g>
      <defs>
        <clipPath id={id}>
          <rect x={x} y={y} width={w} height={h} rx={8} />
        </clipPath>
      </defs>
      <g clipPath={`url(#${id})`}>
        <rect x={x} y={y} width={w} height={h} fill="#3a404c" />
        <rect x={tx} y={y - 8} width={tw} height={th + 8} rx={6 * u} fill={surface} />
        {texture === "grain" &&
          [0.18, 0.36, 0.52, 0.7, 0.86].map((f, i) => (
            <path key={i} d={`M${tx} ${y + th * f} C${tx + tw * 0.3} ${y + th * f - 4 * u} ${tx + tw * 0.6} ${y + th * f + 4 * u} ${tx + tw} ${y + th * f - 2 * u}`} stroke="#000" strokeOpacity={0.16} strokeWidth={1.2} fill="none" />
          ))}
        {texture === "check" &&
          Array.from({ length: 12 * 6 }, (_, i) => {
            const cx = i % 12;
            const cy = Math.floor(i / 12);
            return (cx + cy) % 2 === 0 ? <rect key={i} x={tx + (cx * tw) / 12} y={y + (cy * th) / 6} width={tw / 12} height={th / 6} fill="#fff" fillOpacity={0.22} /> : null;
          })}
        {texture === "stripe" &&
          Array.from({ length: 9 }, (_, i) => <rect key={i} x={tx + (i * tw) / 9} y={y} width={tw / 18} height={th} fill="#000" fillOpacity={0.14} />)}
        {props.map((p, i) => (
          <PropShape key={i} p={p} x={x + p.x * w} y={y + p.y * h} u={u} />
        ))}
        {children}
        {light === "dark" && (
          <g>
            <rect x={x} y={y} width={w} height={h} fill="#05060a" opacity={0.74} />
            {Array.from({ length: 40 }, (_, i) => (
              <circle key={i} cx={x + ((i * 53) % 97) / 97 * w} cy={y + ((i * 31) % 59) / 59 * h} r={0.9} fill="#9ca3af" opacity={0.35} />
            ))}
          </g>
        )}
        {light === "warm" && <rect x={x} y={y} width={w} height={h} fill="#f59e0b" opacity={0.13} />}
      </g>
      <rect x={x} y={y} width={w} height={h} rx={8} fill="none" stroke={frame} strokeWidth={2} />
    </g>
  );
}

function Bulb({ x, y, s = 1, on = true }: { x: number; y: number; s?: number; on?: boolean }) {
  const c = on ? "#fde047" : C.dim;
  return (
    <g transform={`translate(${x} ${y}) scale(${s})`}>
      {on && [0, 45, 90, 135, 180, 225, 270, 315].map((a) => <line key={a} x1={0} y1={-15} x2={0} y2={-20} stroke={c} strokeWidth={2} strokeLinecap="round" transform={`rotate(${a})`} />)}
      <circle r={10} fill={on ? `${c}55` : "none"} stroke={c} strokeWidth={2} />
      <rect x={-4} y={10} width={8} height={5} rx={1} fill={C.muted} />
    </g>
  );
}

/** ✓ / ✗ and a short title over a picture. */
function Verdict({ x, y, ok, title }: { x: number; y: number; ok: boolean; title: string }) {
  return (
    <g>
      <Check x={x + 11} y={y} ok={ok} r={10} />
      <Txt x={x + 28} y={y + 1} anchor="start" size={13} weight={700} color={ok ? "#bbf7d0" : "#fecaca"}>
        {title}
      </Txt>
    </g>
  );
}

function QualityLean({ L }: Ctx) {
  const W = 250;
  const H = 150;
  return (
    <Svg h={262} label={L("Leaning on the table vs. a free hand that helps", "倚靠桌面与空手协助的对比")}>
      <Verdict x={20} y={22} ok={false} title={L("Hand holding you up", "用手撑住身体")} />
      <Scene x={20} y={40} w={W} h={H} props={[{ k: "cloth", x: 0.62, y: 0.42, r: -12 }, { k: "cup", x: 0.84, y: 0.2 }]}>
        <ArmHand x={20 + W * 0.3} y={40 + H * 0.46} s={0.82} left rotate={18} armTo={[20 + W * 0.18, 40 + H + 20]} />
        <ArmHand x={20 + W * 0.64} y={40 + H * 0.34} s={0.82} rotate={-10} armTo={[20 + W * 0.74, 40 + H + 20]} />
        <ellipse cx={20 + W * 0.29} cy={40 + H * 0.5} rx={34} ry={36} fill="none" stroke={C.err} strokeWidth={3} />
      </Scene>
      <Txt x={20 + W / 2} y={208} size={12} color="#fecaca">
        {L("Palm flat on the table, taking your weight", "手掌平压在桌上，承担身体重量")}
      </Txt>
      <Verdict x={290} y={22} ok title={L("The free hand helps", "空着的手参与任务")} />
      <Scene x={290} y={40} w={W} h={H} props={[{ k: "food", x: 0.42, y: 0.48, s: 1.5 }, { k: "cup", x: 0.84, y: 0.2 }]}>
        <ArmHand x={290 + W * 0.25} y={40 + H * 0.5} s={0.78} left rotate={52} up={[true, true, true, false, false]} armTo={[290 + W * 0.1, 40 + H + 20]} />
        <PropShape p={{ k: "sponge", x: 0, y: 0, r: 20 }} x={290 + W * 0.52} y={40 + H * 0.42} u={W / 240} />
        <ArmHand x={290 + W * 0.58} y={40 + H * 0.46} s={0.78} rotate={-16} up={[true, true, true, true, false]} armTo={[290 + W * 0.72, 40 + H + 20]} />
      </Scene>
      <Txt x={290 + W / 2} y={208} size={12} color="#bbf7d0">
        {L("One hand holds the plate, the other scrubs", "一只手拿盘子，另一只手刷洗")}
      </Txt>
      <Txt x={280} y={242} size={12.5} color={C.accentSoft} weight={600}>
        {L("Weight on your feet, never on the table", "重心在脚上，永远不要压在桌上")}
      </Txt>
    </Svg>
  );
}

function QualityDark({ L }: Ctx) {
  const W = 250;
  const H = 140;
  const props: Prop[] = [
    { k: "food", x: 0.36, y: 0.46, s: 1.3 },
    { k: "food", x: 0.62, y: 0.36, s: 1.1 },
    { k: "cup", x: 0.84, y: 0.62 },
    { k: "crumbs", x: 0.2, y: 0.24 },
  ];
  const hands = (x0: number) => (
    <g>
      <ArmHand x={x0 + W * 0.24} y={40 + H * 0.56} s={0.72} left rotate={30} armTo={[x0 + W * 0.12, 40 + H + 20]} />
      <ArmHand x={x0 + W * 0.66} y={40 + H * 0.58} s={0.72} rotate={-20} armTo={[x0 + W * 0.78, 40 + H + 20]} />
    </g>
  );
  return (
    <Svg h={250} label={L("A dark room vs. the lights on", "昏暗房间与开灯后的对比")}>
      <Verdict x={20} y={22} ok={false} title={L("Room too dark", "房间太暗")} />
      <Scene x={20} y={40} w={W} h={H} props={props} light="dark">
        {hands(20)}
      </Scene>
      <Bulb x={244} y={64} s={0.8} on={false} />
      <Txt x={20 + W / 2} y={198} size={12} color="#fecaca">
        {L("Hands, dirt and edges fade into noise", "手、污渍和边缘都淹没在噪点里")}
      </Txt>
      <Verdict x={290} y={22} ok title={L("Lights on", "开灯")} />
      <Scene x={290} y={40} w={W} h={H} props={props}>
        {hands(290)}
      </Scene>
      <Bulb x={514} y={64} s={0.8} />
      <Txt x={290 + W / 2} y={198} size={12} color="#bbf7d0">
        {L("Every crumb and fingertip is clear", "每一粒碎屑、每根手指都清清楚楚")}
      </Txt>
      <Txt x={280} y={232} size={12.5} color={C.accentSoft} weight={600}>
        {L("Calibration balances the light you have. Only the room can add more.", "校准只能平衡现有的光线，只有房间能增加光线。")}
      </Txt>
    </Svg>
  );
}

function QualityMess({ L }: Ctx) {
  const W = 180;
  const H = 100;
  const rows = [
    {
      y: 52,
      ok: false,
      t: L("Already clean", "本来就干净"),
      sub: L("nothing changes", "没有任何变化"),
      start: [{ k: "cloth", x: 0.3, y: 0.55, r: 8 }] as Prop[],
      end: [{ k: "cloth", x: 0.3, y: 0.55, r: 8 }] as Prop[],
    },
    {
      y: 178,
      ok: true,
      t: L("Mess → clean", "脏乱 → 干净"),
      sub: L("a start and a success", "有开始，也有成功"),
      start: [
        { k: "food", x: 0.3, y: 0.4 },
        { k: "food", x: 0.55, y: 0.62, r: 30 },
        { k: "cup", x: 0.78, y: 0.3 },
        { k: "cup", x: 0.16, y: 0.72 },
        { k: "crumbs", x: 0.6, y: 0.24 },
        { k: "crumbs", x: 0.38, y: 0.74, r: 90 },
        { k: "spill", x: 0.8, y: 0.62 },
      ] as Prop[],
      end: [
        { k: "stack", x: 0.3, y: 0.45 },
        { k: "cup", x: 0.62, y: 0.4 },
        { k: "cup", x: 0.74, y: 0.4 },
        { k: "cloth", x: 0.78, y: 0.7, r: 4 },
      ] as Prop[],
    },
  ];
  return (
    <Svg h={300} label={L("A clean-up take needs a visible mess", "清洁类录制需要明显的脏乱")}>
      <Txt x={130 + W / 2} y={30} size={12} color={C.cyan} weight={700}>
        {L("START", "开始")}
      </Txt>
      <Txt x={345 + W / 2} y={30} size={12} color={C.ok} weight={700}>
        {L("END", "结束")}
      </Txt>
      {rows.map((r, i) => (
        <g key={i}>
          <Check x={34} y={r.y + 30} ok={r.ok} r={12} />
          <Txt x={64} y={r.y + 62} size={12.5} weight={700} color={r.ok ? "#bbf7d0" : "#fecaca"}>
            {r.t}
          </Txt>
          <Txt x={64} y={r.y + 80} size={11} color={C.muted}>
            {r.sub}
          </Txt>
          <Scene x={130} y={r.y} w={W} h={H} props={r.start} frame={r.ok ? `${C.ok}88` : C.border} />
          <Arrow x1={316} y1={r.y + H / 2} x2={338} y2={r.y + H / 2} color={r.ok ? C.ok : C.muted} />
          <Scene x={345} y={r.y} w={W} h={H} props={r.end} frame={r.ok ? `${C.ok}88` : C.border} />
        </g>
      ))}
    </Svg>
  );
}

/** Someone's lower legs seen from above, trousers and shoes, pointing along +y. */
function Legs({ x, y, s = 1, r = 0 }: { x: number; y: number; s?: number; r?: number }) {
  return (
    <g transform={`translate(${x} ${y}) rotate(${r}) scale(${s})`}>
      {[-12, 12].map((dx) => (
        <g key={dx}>
          <rect x={dx - 9} y={-46} width={18} height={60} rx={8} fill="#3b5b8f" stroke="#1e3a66" strokeWidth={1.2} />
          <ellipse cx={dx} cy={20} rx={9} ry={13} fill="#e4e4e7" stroke="#52525b" strokeWidth={1.2} />
        </g>
      ))}
    </g>
  );
}

function QualityPeople({ L }: Ctx) {
  const W = 250;
  const H = 140;
  const props: Prop[] = [
    { k: "food", x: 0.36, y: 0.4, s: 1.2 },
    { k: "cloth", x: 0.56, y: 0.48, r: 10, c: "#14b8a6" },
  ];
  return (
    <Svg h={262} label={L("Other people in the picture", "画面中的其他人")}>
      <Verdict x={20} y={22} ok title={L("Legs pass for a moment", "腿一闪而过")} />
      <Scene x={20} y={40} w={W} h={H} props={props}>
        <ArmHand x={20 + W * 0.34} y={40 + H * 0.56} s={0.7} rotate={-8} armTo={[20 + W * 0.44, 40 + H + 20]} />
        <Legs x={20 + W + 4} y={40 + H * 0.78} s={0.9} r={-100} />
      </Scene>
      <Pill x={20 + W / 2} y={200} w={200} text={L("1 second at the edge: tolerated", "边缘 1 秒：可以容忍")} color={C.warn} />
      <Verdict x={290} y={22} ok={false} title={L("Someone sits at your table", "有人坐在你的桌旁")} />
      <Scene x={290} y={40} w={W} h={H} props={props}>
        <ArmHand x={290 + W * 0.34} y={40 + H * 0.56} s={0.7} rotate={-8} armTo={[290 + W * 0.3, 40 + H + 20]} />
        <Legs x={290 + W * 0.8} y={40 + H * 0.56} s={0.95} r={90} />
        <ellipse cx={290 + W * 0.82} cy={40 + H * 0.56} rx={44} ry={36} fill="none" stroke={C.err} strokeWidth={3} />
      </Scene>
      <Pill x={290 + W / 2} y={200} w={200} text={L("in view for minutes: not okay", "入镜好几分钟：不行")} color={C.err} />
      <Txt x={280} y={240} size={12.5} color={C.accentSoft} weight={600}>
        {L("Aim for nobody in view, and never a face", "目标是画面里没有其他人，绝不能出现人脸")}
      </Txt>
    </Svg>
  );
}

const PREV_PROPS: Prop[] = [
  { k: "food", x: 0.3, y: 0.45, s: 1.2 },
  { k: "bowl", x: 0.52, y: 0.3 },
  { k: "cup", x: 0.7, y: 0.55 },
  { k: "cloth", x: 0.16, y: 0.7, r: -6 },
];

function VarietyPrev({ L }: Ctx) {
  return (
    <Svg h={300} label={L("The previous episode's first frame on the station", "工作站上的上一条录制首帧")}>
      <Scene x={14} y={14} w={532} h={272} props={PREV_PROPS} />
      <rect x={140} y={24} width={180} height={50} rx={10} fill="#0c0e13" fillOpacity={0.86} />
      <Txt x={230} y={42} size={14} weight={700}>
        {L("Washing Dishes", "洗碗")}
      </Txt>
      <Txt x={230} y={62} size={11} color={C.muted}>
        {L("Trial 13", "第 13 次")}
      </Txt>
      <rect x={340} y={24} width={196} height={136} rx={10} fill="#0c0e13" fillOpacity={0.96} stroke={C.border} />
      <circle cx={353} cy={40} r={3.5} fill="#22d3ee" />
      <Txt x={362} y={41} anchor="start" size={8.6} color="#cbd5e8" weight={700}>
        {L("PREVIOUS EPISODE · INITIAL FRAME", "上一条录制 · 首帧")}
      </Txt>
      <Scene x={348} y={52} w={180} h={100} props={PREV_PROPS} />
      <Arrow x1={438} y1={208} x2={438} y2={168} color={C.warn} />
      <rect x={340} y={212} width={196} height={60} rx={10} fill="#0c0e13" fillOpacity={0.9} stroke={`${C.warn}aa`} />
      <Txt x={438} y={233} size={12} color={C.warn} weight={700}>
        {L("Same as what you see now?", "和现在的画面一样？")}
      </Txt>
      <Txt x={438} y={253} size={12} color="#fde68a">
        {L("Change something first", "先改变点什么")}
      </Txt>
      <rect x={24} y={240} width={250} height={34} rx={17} fill="#0c0e13" fillOpacity={0.86} />
      <Txt x={149} y={258} size={12} color={C.muted}>
        {L("Between takes: top right in the glasses", "两段之间：眼镜画面右上角")}
      </Txt>
    </Svg>
  );
}

function VarietyCompare({ L }: Ctx) {
  const W = 180;
  const H = 100;
  const varied: Prop[] = [
    { k: "food", x: 0.66, y: 0.36, s: 1.1 },
    { k: "food", x: 0.42, y: 0.62, s: 0.9 },
    { k: "bowl", x: 0.24, y: 0.3, c: "#fecaca" },
    { k: "cloth", x: 0.86, y: 0.72, r: 20, c: "#f472b6" },
  ];
  return (
    <Svg h={316} label={L("Two takes too similar vs. two takes varied", "两段太相似与两段有变化的对比")}>
      <Txt x={130 + W / 2} y={24} size={12} color={C.muted} weight={700}>
        {L("Take 12", "第 12 段")}
      </Txt>
      <Txt x={345 + W / 2} y={24} size={12} color={C.muted} weight={700}>
        {L("Take 13", "第 13 段")}
      </Txt>
      <Check x={34} y={70} ok={false} r={12} />
      <Txt x={64} y={102} size={12.5} weight={700} color="#fecaca">
        {L("Too similar", "太相似")}
      </Txt>
      <Txt x={64} y={120} size={11} color={C.muted}>
        {L("adds little", "价值很小")}
      </Txt>
      <Scene x={130} y={40} w={W} h={H} props={PREV_PROPS} />
      <Scene x={345} y={40} w={W} h={H} props={PREV_PROPS} frame={`${C.err}88`} />
      <Txt x={345 + W / 2} y={156} size={11} color="#fecaca">
        {L("same places, same light, same cloth", "同样的位置、光线和抹布")}
      </Txt>
      <Check x={34} y={210} ok r={12} />
      <Txt x={64} y={242} size={12.5} weight={700} color="#bbf7d0">
        {L("Varied", "有变化")}
      </Txt>
      <Txt x={64} y={260} size={11} color={C.muted}>
        {L("each take adds", "每段都有价值")}
      </Txt>
      <Scene x={130} y={180} w={W} h={H} props={PREV_PROPS} />
      <Scene x={345} y={180} w={W} h={H} props={varied} surface="#4b6a8a" texture="check" light="warm" frame={`${C.ok}88`} />
      <Txt x={345 + W / 2} y={296} size={11} color="#bbf7d0">
        {L("items moved · new cloth · lamp light", "物品换了位置 · 换了桌布 · 台灯光")}
      </Txt>
    </Svg>
  );
}

function VarietyAxes({ L }: Ctx) {
  const cards = [
    { t: L("How you do it", "做法"), s: L("order · hand · pace · grip", "顺序 · 主导手 · 速度 · 握法") },
    { t: L("Where things are", "物品位置"), s: L("move · add · swap", "挪动 · 增加 · 更换") },
    { t: L("The light", "光线"), s: L("lamp · ceiling · daylight", "台灯 · 顶灯 · 日光") },
    { t: L("The surface", "台面"), s: L("table · cloth · board", "桌子 · 桌布 · 案板") },
  ];
  const cw = 122;
  const icon = (i: number, cx: number) => {
    const cy = 82;
    if (i === 0)
      return (
        <g>
          <Txt x={cx} y={cy - 22} size={15} weight={700} mono color={C.muted}>
            1 2 3
          </Txt>
          <Arrow x1={cx} y1={cy - 10} x2={cx} y2={cy + 8} color={C.accentSoft} />
          <Txt x={cx} y={cy + 22} size={15} weight={700} mono color={C.accentSoft}>
            2 1 3
          </Txt>
        </g>
      );
    if (i === 1)
      return (
        <g>
          <circle cx={cx - 26} cy={cy - 8} r={11} fill="none" stroke={C.dim} strokeWidth={1.5} strokeDasharray="3 3" />
          <Arrow x1={cx - 14} y1={cy - 2} x2={cx + 8} y2={cy + 10} color={C.accentSoft} />
          <PropShape p={{ k: "plate", x: 0, y: 0 }} x={cx + 22} y={cy + 14} u={0.8} />
          <PropShape p={{ k: "cup", x: 0, y: 0 }} x={cx - 18} y={cy + 22} u={0.9} />
          <PropShape p={{ k: "box", x: 0, y: 0, r: -15 }} x={cx + 22} y={cy - 22} u={0.7} />
        </g>
      );
    if (i === 2)
      return (
        <g>
          <Bulb x={cx - 20} y={cy} s={1.1} />
          <circle cx={cx + 24} cy={cy} r={10} fill="#fb923c" />
          {[0, 60, 120, 180, 240, 300].map((a) => (
            <line key={a} x1={cx + 24} y1={cy - 14} x2={cx + 24} y2={cy - 19} stroke="#fb923c" strokeWidth={2} strokeLinecap="round" transform={`rotate(${a} ${cx + 24} ${cy})`} />
          ))}
        </g>
      );
    return (
      <g>
        <Scene x={cx - 50} y={cy - 30} w={30} h={60} texture="grain" />
        <Scene x={cx - 15} y={cy - 30} w={30} h={60} surface="#4b6a8a" texture="check" />
        <Scene x={cx + 20} y={cy - 30} w={30} h={60} surface="#a3a3a3" texture="stripe" />
      </g>
    );
  };
  return (
    <Svg h={230} label={L("Four ways to vary a take", "让录制有变化的四种方式")}>
      {cards.map((c, i) => {
        const x = 20 + i * (cw + 10);
        const cx = x + cw / 2;
        return (
          <g key={i}>
            <Box x={x} y={20} w={cw} h={172} />
            {icon(i, cx)}
            <Txt x={cx} y={148} size={13} weight={700}>
              {c.t}
            </Txt>
            <Txt x={cx} y={170} size={10} color={C.muted}>
              {c.s}
            </Txt>
          </g>
        );
      })}
      <Txt x={280} y={214} size={12.5} color={C.accentSoft} weight={600}>
        {L("Change at least one before every take", "每段开始前至少改变一样")}
      </Txt>
    </Svg>
  );
}
