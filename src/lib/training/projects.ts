/**
 * Project modules: one course per active project, built from the project's
 * rules in the registry (the same rules every take is checked against), plus
 * hand-written guidance for the projects that have it.
 *
 * A lesson's version is its guide revision plus a hash of the rules it
 * teaches, so changing a project's take length asks people to review the
 * length lesson and nothing else.
 */
import type { ProjectRules } from "../registry";
import { t, type Course, type Lesson, type Question, type Step, type T, type TrainingProject } from "./types";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** FNV-1a, base 36: a short, stable fingerprint of what a lesson teaches. */
export function fingerprint(value: unknown): string {
  const s = JSON.stringify(value ?? null);
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

function dur(sec: number): T {
  if (sec >= 60 && sec % 60 === 0) return t(`${sec / 60} min`, `${sec / 60} 分钟`);
  if (sec >= 60) {
    const m = Math.round(sec / 6) / 10;
    return t(`${m} min`, `${m} 分钟`);
  }
  return t(`${sec} s`, `${sec} 秒`);
}

function lengthText(d: { min?: number; max?: number }): T {
  if (d.min != null && d.max != null) return t(`${dur(d.min).en} to ${dur(d.max).en}`, `${dur(d.min).zh}到${dur(d.max).zh}`);
  if (d.min != null) return t(`at least ${dur(d.min).en}`, `至少 ${dur(d.min).zh}`);
  return t(`at most ${dur(d.max!).en}`, `最多 ${dur(d.max!).zh}`);
}

/** Put the right answer at a stable but not always-first position. */
function arrange(right: T, wrong: T[], seed: string): { options: T[]; answer: number } {
  const n = wrong.length + 1;
  const at = parseInt(fingerprint(seed).slice(-2), 36) % n;
  const options = [...wrong];
  options.splice(at, 0, right);
  return { options, answer: at };
}

function q(id: string, question: T, right: T, wrong: T[], why: T): Question {
  return { q: question, ...arrange(right, wrong, id), why };
}

// ---------------------------------------------------------------------------
// Hand-written guidance
// ---------------------------------------------------------------------------

type Guide = {
  /** Bump when the guidance itself changes meaning. */
  rev: number;
  intro: T[];
  keyRules?: T[];
  doList?: T[];
  dontList?: T[];
  /** Extra steps for the first lesson. */
  steps?: Step[];
  quiz?: Question[];
};

const PRIVACY_RULES: T[] = [
  t("No other people, names, readable papers or screens, or license plates.", "不能出现其他人、姓名、能看清的纸张或屏幕、车牌。"),
  t("Show the start, do the whole task, show the finished result.", "先展示开始状态，完整做完任务，最后展示完成结果。"),
  t("Keep your hands in the middle of the view and move your head slowly.", "双手保持在画面中间，头部转动要慢。"),
];

const NARRATION_RULES: T[] = [
  t("Do the action first, then say what you did.", "先做动作，再说你刚才做了什么。"),
  t("Keep talking while your hands are working.", "双手在干活时，嘴不要停。"),
];

const WIRESTOCK_TASKS: Step = {
  title: t("Which tasks", "哪些任务"),
  body: [
    t(
      "Choose a real task with many steps that you know how to do well, from the list. Simple cleaning, dishwashing and laundry only in small amounts, and only when your Lead asks for them.",
      "从任务列表中选择一项你熟练掌握的、真实的、多步骤的任务。简单的打扫、洗碗、洗衣服只能占很少一部分，并且只在主管安排时才录。",
    ),
  ],
  bullets: [
    t("Trades and industrial: courier station warehousing, supermarket shelf stocking, assembly and packaging, car maintenance.", "专业工种与工业：快递站仓储、超市货架补货、组装与包装、汽车保养。"),
    t("Repairs and DIY: appliance repair, e-bike maintenance, commercial greenhouse work.", "维修与 DIY：家电维修、电动自行车保养、商业温室作业。"),
    t("Textile and craft: machine sewing in a garment workshop, cutting, hand stitching.", "纺织与手工艺：服装车间机器缝纫、裁剪、手工缝制。"),
    t("Specialized and lab: lab protocols, liquid transfer, weighing, solution preparation.", "专业与实验室：实验室操作流程、液体转移、称量、溶液配制。"),
  ],
  tip: t("Always in a real working environment, done by someone who knows the work.", "必须在真实的工作环境中，由熟悉这项工作的人完成。"),
};

function wirestockGuide(r: ProjectRules): Guide {
  const live = r.narration === "live";
  return {
    rev: 1,
    intro: [
      t(
        "Wirestock buys first-person video of real hand work. Wirestock checks every clip against its recording rules: a clip that breaks any one of them is rejected and not paid.",
        "Wirestock 采购真实手部操作的第一人称视频。Wirestock 会按照录制规范逐条检查每一段视频：违反任何一条，这段视频就会被拒收，不予付款。",
      ),
    ],
    keyRules: [...(live ? NARRATION_RULES : []), ...PRIVACY_RULES],
    steps: [WIRESTOCK_TASKS],
    quiz: [
      q(
        "ws-reject",
        t("What happens to a Wirestock clip that breaks one rule?", "违反一条规则的 Wirestock 视频会怎样？"),
        t("It is rejected and not paid", "被拒收，不予付款"),
        [t("It is accepted with a warning", "带警告被接受"), t("Only that part is cut out", "只剪掉那一部分")],
        t("Wirestock checks every rule on every clip.", "Wirestock 会逐条检查每一段视频。"),
      ),
    ],
  };
}

function wirestockMyGuide(r: ProjectRules): Guide {
  const g = wirestockGuide(r);
  return {
    rev: 1,
    intro: [
      t(
        "Wirestock MY is the Kuala Lumpur collection for Wirestock: 1920×1080 stereo video at 60 frames a second. Every take the stations record from 26 Nov 2026 on (except TEST) belongs to it.",
        "Wirestock MY 是为 Wirestock 在吉隆坡进行的采集：1920×1080 双目视频，每秒 60 帧。从 2026 年 11 月 26 日起，工作站录制的每一段（TEST 除外）都属于这个项目。",
      ),
      ...g.intro,
    ],
    keyRules: g.keyRules,
    doList: [
      t("Switch the lights on over the sink and the worktop before you calibrate.", "校准前打开水槽和台面上方的灯。"),
      t("Vary the place, angle, light and objects between takes.", "每段之间变换地点、角度、光线和物品摆放。"),
    ],
    dontList: [
      t("Don't record into a dark sink or cupboard: footage that reads dark for most of the take is rejected.", "不要对着昏暗的水槽或柜子录：大部分时间偏暗的视频会被拒收。"),
    ],
    steps: [
      {
        title: t("Light the work", "把工作区域照亮"),
        visual: { id: "light" },
        body: [
          t(
            "Dark footage is the most common reason Wirestock MY takes fail. One Washing Dishes take spent six of nine minutes at brightness 54–71 and looked plainly dark; well-lit footage reads 100–120.",
            "画面太暗是 Wirestock MY 录制不合格最常见的原因。有一段“洗碗”录制，9 分钟中有 6 分钟亮度只有 54–71，画面明显发暗；光线充足的画面亮度在 100–120。",
          ),
        ],
      },
    ],
    quiz: g.quiz,
  };
}

const GUIDES: Record<string, (r: ProjectRules) => Guide> = {
  wirestock: wirestockGuide,
  "wirestock-my": wirestockMyGuide,
};

// ---------------------------------------------------------------------------
// Lessons
// ---------------------------------------------------------------------------

function briefLesson(p: TrainingProject, guide: Guide | null): Lesson {
  const r = p.rules || {};
  const tasks = p.tasks.length
    ? p.tasks.map((x) => t(x.name, x.nameZh || x.name))
    : [t("Any active task your Lead assigns.", "主管分配的任何有效任务。")];
  const steps: Step[] = [
    {
      title: t(`About ${p.name}`, `关于 ${p.name}`),
      visual: { id: "rule-card", params: { project: p.id } },
      body: [
        ...(guide?.intro || []),
        ...(p.description ? [t(p.description, p.description)] : []),
        ...(p.client ? [t(`Client: ${p.client}.`, `客户：${p.client}。`)] : []),
        ...(p.sites.length ? [t(`Recorded in: ${p.sites.join(", ")}.`, `采集地点：${p.sites.join("、")}。`)] : []),
      ],
      bullets: guide?.keyRules,
      doList: guide?.doList,
      dontList: guide?.dontList,
    },
    {
      title: t("Tasks in this project", "本项目的任务"),
      bullets: tasks,
      body: [
        t(
          "Select the task you will really do; your Lead may have locked it. Practice and test takes go under TEST only, never under this project's tasks.",
          "选择你实际要做的任务；主管可能已经锁定。练习和测试只能选 TEST，不要用本项目的任务。",
        ),
      ],
    },
    ...(guide?.steps || []),
  ];
  const quiz: Question[] = [
    q(
      `${p.id}-test`,
      t(`You want to practise before recording for ${p.name}. Where does the practice take go?`, `为 ${p.name} 正式录制前你想先练习，练习录制选哪里？`),
      t("Under the TEST task", "TEST 任务"),
      [t(`Under one of ${p.name}'s tasks`, `${p.name} 的某个任务`), t("Anywhere, it is deleted later", "随便，之后会删掉")],
      t("Practice under a real task ends up in the client's data.", "在真实任务下练习会混进客户的数据。"),
    ),
    ...(guide?.quiz || []),
  ];
  // One question only a reader of the rules gets right; every wrong option
  // contradicts one of this project's rules.
  const rules = ruleLines(r);
  const wrong: T[] = [];
  if (r.durationSec) wrong.push(t("Takes may be any length", "录制时长不限"));
  if (r.handsInFrameMinPct != null) wrong.push(t("Hands don't need to be in view", "双手不需要在画面内"));
  if (r.narration === "live") wrong.push(t("You don't need to talk during takes", "录制时不需要说话"));
  if (r.narration === "post" || r.narration === "none") wrong.push(t("Narrate one sentence every 8–10 seconds", "每 8 到 10 秒解说一句"));
  if (r.brightness) wrong.push(t("Dark footage is fine", "画面暗也没关系"));
  if (rules.length && wrong.length) {
    quiz.push(
      q(
        `${p.id}-rule`,
        t(`Which of these is one of ${p.name}'s rules?`, `以下哪一条是 ${p.name} 的规则？`),
        rules[0],
        wrong.slice(0, 2),
        t("The rules card lists every rule takes are checked against.", "规则卡片列出了检查录制的所有规则。"),
      ),
    );
  }
  return {
    id: "about",
    title: t(`About ${p.name}`, `关于 ${p.name}`),
    summary: t("Who the data is for, the tasks, and the rules at a glance.", "数据给谁用、有哪些任务，以及规则一览。"),
    minutes: 3,
    version: `${guide?.rev ?? 0}.${fingerprint([p.name, p.client])}`,
    steps,
    quiz,
  };
}

/** The rules in plain words, for the card and the brief's question. */
export function ruleLines(r: ProjectRules): T[] {
  const out: T[] = [];
  if (r.durationSec && (r.durationSec.min != null || r.durationSec.max != null)) {
    const l = lengthText(r.durationSec);
    out.push(t(`Takes are ${l.en} long`, `每段时长${l.zh}`));
  }
  if (r.narration === "live") out.push(t("Narrate live while you work", "边做边现场解说"));
  if (r.narration === "post") out.push(t("Narration is added after recording: pause between steps", ""));
  if (r.narration === "none") out.push(t("No narration", "无需解说"));
  if (r.audio === "required") out.push(t("Audio must be recorded", "必须录音"));
  if (r.audio === "off") out.push(t("No audio is recorded", "不录音"));
  if (r.handsInFrameMinPct != null) out.push(t(`Hands in view at least ${r.handsInFrameMinPct}% of the take`, `至少 ${r.handsInFrameMinPct}% 的时间双手在画面内`));
  if (r.maxFastRotationPct != null) out.push(t(`Fast head turns at most ${r.maxFastRotationPct}% of the take`, `快速转头不超过 ${r.maxFastRotationPct}% 的时间`));
  if (r.brightness) out.push(t(`Brightness ${r.brightness.min ?? 0}–${r.brightness.max ?? 255}`, `亮度 ${r.brightness.min ?? 0}–${r.brightness.max ?? 255}`));
  if (r.resolution || r.fps?.length) {
    const res = r.resolution === "HD1080" ? "1920×1080" : r.resolution || "";
    const fps = r.fps?.length ? `${r.fps.join("/")} fps` : "";
    out.push(t([res, fps].filter(Boolean).join(", "), [res, fps].filter(Boolean).join("，")));
  }
  if (r.breakAfterMin != null) out.push(t(`Gaps over ${r.breakAfterMin} min count as breaks`, `间隔超过 ${r.breakAfterMin} 分钟算作休息`));
  if (r.calibrationMaxAgeH != null) out.push(t(`Calibrate at least every ${r.calibrationMaxAgeH} h`, `至少每 ${r.calibrationMaxAgeH} 小时校准一次`));
  return out;
}

function lengthLesson(p: TrainingProject): Lesson | null {
  const d = p.rules.durationSec;
  const brk = p.rules.breakAfterMin;
  if (!d && brk == null) return null;
  const steps: Step[] = [];
  const quiz: Question[] = [];
  if (d && (d.min != null || d.max != null)) {
    const l = lengthText(d);
    steps.push({
      title: t("How long a take is", "每段录多长"),
      visual: { id: "rule-length", params: { min: d.min ?? null, max: d.max ?? null } },
      body: [
        t(`A ${p.name} take must be ${l.en} long. Shorter or longer takes are rejected.`, `${p.name} 的每段录制时长必须${l.zh}。太短或太长都会被拒收。`),
        t(
          "Plan the task so the whole thing fits: show the start, do the whole task, show the result. The REC timer in the glasses shows how long you have been recording.",
          "规划好任务，让整个过程都在时长内：展示开始状态，完整做完任务，展示结果。眼镜里 REC 旁的计时器显示已录制的时长。",
        ),
      ],
      ...(d.min != null && d.max != null && d.max >= 600
        ? { tip: t("Aim for 5 to 10 minutes.", "尽量控制在 5 到 10 分钟。") }
        : {}),
      doList: d.min != null ? [t(`If a task is done in less than ${dur(d.min).en}, choose a fuller task (more steps), not a slower one.`, `如果任务不到 ${dur(d.min).zh}就做完了，换一个步骤更多的任务，而不是故意放慢。`)] : undefined,
      dontList: [t("Don't repeat the same steps to fill time.", "不要为了凑时间重复同样的步骤。")],
    });
    const wrong: T[] = [t("Any length", "时长不限")];
    if (d.min != null) wrong.push(t(`Under ${dur(d.min).en} is fine`, `少于 ${dur(d.min).zh}也可以`));
    else wrong.push(t(`More than ${dur(d.max!).en} is fine`, `超过 ${dur(d.max!).zh}也可以`));
    quiz.push(q(`${p.id}-len`, t(`How long may a ${p.name} take be?`, `${p.name} 的每段录制可以多长？`), t(l.en, l.zh), wrong, t("Takes outside the length are rejected.", "超出时长范围的录制会被拒收。")));
  }
  if (brk != null) {
    steps.push({
      title: t("Short resets between takes", "两段之间的准备要短"),
      visual: { id: "rule-breaks", params: { min: brk } },
      body: [
        t(
          `Between takes you reset the scene. A gap of more than ${brk} minutes counts as a break in your figures on My performance; shorter gaps count as reset time.`,
          `两段之间你需要重新布置场景。间隔超过 ${brk} 分钟会在“我的表现”里算作休息；更短的间隔算作准备时间。`,
        ),
        t("Keep resets short and take the agreed breaks.", "准备时间要短，按约定时间休息。"),
      ],
    });
    quiz.push(
      q(
        `${p.id}-brk`,
        t(`You spend ${brk + 5} minutes between two takes. How does it count?`, `两段之间你用了 ${brk + 5} 分钟，这算什么？`),
        t("As a break", "算作休息"),
        [t("As recording time", "算作录制时间"), t("It isn't counted", "不计算")],
        t(`Gaps over ${brk} minutes count as breaks.`, `超过 ${brk} 分钟的间隔算作休息。`),
      ),
    );
  }
  return {
    id: "length",
    title: t("Take length and rhythm", "时长与节奏"),
    summary: t("How long each take is, and the time between takes.", "每段录多长，以及两段之间的时间。"),
    minutes: 2,
    version: `1.${fingerprint([d, brk])}`,
    steps,
    quiz,
  };
}

function voiceLesson(p: TrainingProject): Lesson | null {
  const { audio, narration } = p.rules;
  if (!audio && !narration) return null;
  const steps: Step[] = [];
  const quiz: Question[] = [];
  const params = { audio: audio || "optional", narration: narration || "none" };
  if (narration === "live") {
    steps.push({
      title: t("Narrate live", "现场解说"),
      visual: { id: "narration" },
      body: [
        t(
          `${p.name} takes are narrated live: finish an action, then say what you did, in one full sentence, at least every 8–10 seconds. Describe the scene at the start, when you move and while you wait.`,
          `${p.name} 的录制需要现场解说：完成一个动作后，用一句完整的话说出你刚才做了什么，至少每 8 到 10 秒说一句。开始时、移动时和等待时描述周围环境。`,
        ),
      ],
      ...(audio === "required"
        ? { warn: t("A take without usable audio is rejected. If the mic check fails, fix the mic; don't record anyway.", "没有可用音频的录制会被拒收。麦克风检查不通过时，先把麦克风弄好，不要强行录制。") }
        : {}),
      doList: [t("“我把电源线拔了下来。” I unplugged the power cable.", "“我把电源线拔了下来。”")],
      dontList: [t("“我现在要拔电源线。” Now I'm going to unplug the cable.", "“我现在要拔电源线。”")],
    });
    quiz.push(
      q(
        `${p.id}-narr`,
        t(`Do you talk during a ${p.name} take?`, `${p.name} 录制时需要说话吗？`),
        t("Yes: after each action, say what you did", "需要：每做完一个动作，说出你刚才做了什么"),
        [t("No, narration is added later", "不需要，之后补充解说"), t("Only at the start", "只在开始时说")],
        t("This project needs live narration over the whole clip.", "本项目需要整段视频都有现场解说。"),
      ),
    );
    if (audio === "required") {
      quiz.push(
        q(
          `${p.id}-mic`,
          t("The mic check fails twice. What do you do?", "麦克风检查两次都没通过，你怎么做？"),
          t("Reseat the mic close to your mouth; if it still fails, tell your Lead", "重新插好麦克风并靠近嘴边；仍然不行就告诉主管"),
          [t("Press “record anyway”", "按“仍然录制”"), t("Switch audio off in Settings", "在设置里关闭音频")],
          t("Audio is required: a take without it is rejected.", "本项目要求录音：没有音频的录制会被拒收。"),
        ),
      );
    }
  } else if (narration === "post") {
    // New wording is English only (the Chinese view shows it in English).
    steps.push({
      title: t("Narration is added later: leave room for it", ""),
      visual: { id: "narration-gaps" },
      body: [
        t(
          `Narration is still part of every ${p.name} take, even when the station records no audio. It is added after recording: someone watches your video and says what you did, step by step.`,
          "",
        ),
        t(
          "The words go into the short moments between your actions. Finish a step, pause for a moment, then start the next one. If your hands never stop, there is no moment to say what happened.",
          "",
        ),
        audio === "off"
          ? t("You don't need to talk during takes. The station records no audio for this project, and there is no mic check.", "")
          : t("You don't need to talk during takes. The station may still record sound: keep the place quiet (no music or TV).", ""),
      ],
      doList: [t("Finish an action, pause for a moment, then start the next.", "")],
      dontList: [t("Don't run one step straight into the next without a break.", "")],
      warn: t("Still never say a name, and never read papers or screens aloud.", "仍然不能说出任何姓名，也不要朗读纸张或屏幕上的内容。"),
    });
    quiz.push(
      q(
        `${p.id}-narr`,
        t(`${p.name} narration is added after recording. What does that ask of you during a take?`, ""),
        t("Pause for a moment after each step, so there is room to say what happened", ""),
        [t("Nothing: keep your hands moving from start to end", ""), t("Stop the take after every step", "")],
        t("The words are added over your video later, and they only fit in the pauses between actions.", ""),
      ),
    );
  } else {
    steps.push({
      title: t("No narration", "无需解说"),
      visual: { id: "audio-off", params },
      body: [
        t(`${p.name} takes have no narration. You don't need to talk during takes.`, `${p.name} 的录制不需要解说。录制时你不需要说话。`),
        audio === "off"
          ? t("The station records no audio for this project, and there is no mic check.", "本项目工作站不录音，也没有麦克风检查。")
          : t("The station may still record sound: keep the place quiet (no music or TV).", "工作站仍可能录音：保持环境安静（不要放音乐或开电视）。"),
      ],
      warn: t("Still never say a name, and never read papers or screens aloud.", "仍然不能说出任何姓名，也不要朗读纸张或屏幕上的内容。"),
    });
    quiz.push(
      q(
        `${p.id}-narr`,
        t(`Do you narrate during a ${p.name} take?`, `${p.name} 录制时需要解说吗？`),
        t("No, this project has no narration", "不需要，本项目无需解说"),
        [t("Yes, one sentence every 8–10 seconds", "需要，每 8 到 10 秒一句"), t("Only when the Lead watches", "只在主管看着时")],
        t("Follow the project's rule; names are never allowed either way.", "按项目规则执行；无论哪种都不能说出姓名。"),
      ),
    );
  }
  return {
    id: "voice",
    title: t("Narration and audio", "解说与音频"),
    summary:
      narration === "live"
        ? t("This project is narrated live.", "本项目需要现场解说。")
        : narration === "post"
          ? t("Narration is added later: pause between steps to leave room for it.", "")
          : t("Whether you talk during takes.", "录制时是否需要说话。"),
    minutes: 2,
    // 2: added-later narration now asks for pauses between steps.
    version: `${narration === "post" ? 2 : 1}.${fingerprint([audio, narration])}`,
    steps,
    quiz,
  };
}

function handsLesson(p: TrainingProject): Lesson | null {
  const { handsInFrameMinPct: hands, maxFastRotationPct: fast, maxHandSpeed } = p.rules;
  if (hands == null && fast == null) return null;
  const steps: Step[] = [];
  const quiz: Question[] = [];
  if (hands != null) {
    steps.push({
      title: t("Hands in view", "双手在画面内"),
      visual: { id: "rule-hands", params: { pct: hands } },
      body: [
        t(
          `Your hands, or a tool in your hand, must be in view at least ${hands}% of the time you are working.`,
          `干活时，至少 ${hands}% 的时间要能看到你的双手或手中的工具。`,
        ),
        t("The green box in the glasses shows where to keep them.", "眼镜里的绿色框标出了双手应该在的位置。"),
      ],
      ...(maxHandSpeed != null
        ? { tip: t("Move your hands steadily: very fast hand movements are flagged too.", "双手动作要平稳：动作太快也会被标记。") }
        : {}),
    });
    quiz.push(
      q(
        `${p.id}-hands`,
        t(`How much of a ${p.name} take must show your hands?`, `${p.name} 的录制中，至少多少时间要能看到双手？`),
        t(`At least ${hands}%`, `至少 ${hands}%`),
        [t(`At least ${Math.max(5, Math.round(hands / 3))}%`, `至少 ${Math.max(5, Math.round(hands / 3))}%`), t("It doesn't matter", "无所谓")],
        t("Takes with too little hand work are rejected.", "双手出现太少的录制会被拒收。"),
      ),
    );
  }
  if (fast != null) {
    steps.push({
      title: t("Slow head movement", "头部慢动"),
      visual: { id: "rule-motion", params: { pct: fast } },
      body: [
        t(
          `At most ${fast}% of a take may have fast head movement (turning faster than about 100° a second). Turn your whole body slowly to look somewhere else.`,
          `每段录制中，快速转头（每秒超过约 100°）的时间不能超过 ${fast}%。要看别处时，慢慢转动整个身体。`,
        ),
      ],
    });
    quiz.push(
      q(
        `${p.id}-fast`,
        t("You need to look at a shelf to your left.", "你需要看左边的架子。"),
        t("Turn your whole body slowly", "慢慢转动整个身体"),
        [t("Glance quickly, it's only a second", "快速看一眼，就一秒"), t("Stop the take first", "先停止录制")],
        t(`Fast turns blur the video; more than ${fast}% of the take rejects it.`, `快速转头会让画面模糊，超过 ${fast}% 就会被拒收。`),
      ),
    );
  }
  return {
    id: "hands",
    title: t("Hands and head", "双手与头部"),
    summary: t("How much hand work must show, and how fast you may turn.", "双手要出现多少，以及转头可以多快。"),
    minutes: 2,
    version: `1.${fingerprint([hands, fast, maxHandSpeed])}`,
    steps,
    quiz,
  };
}

function pictureLesson(p: TrainingProject): Lesson | null {
  const { brightness, maxDropPct, maxGapMs, calibrationMaxAgeH } = p.rules;
  if (!brightness && maxDropPct == null && maxGapMs == null && calibrationMaxAgeH == null) return null;
  const steps: Step[] = [];
  const quiz: Question[] = [];
  if (brightness) {
    steps.push({
      title: t("Bright enough, not too bright", "够亮，但不过亮"),
      visual: { id: "rule-brightness", params: { min: brightness.min ?? 0, max: brightness.max ?? 255 } },
      body: [
        t(
          `The picture's brightness (0 is black, 255 is white) must stay between ${brightness.min ?? 0} and ${brightness.max ?? 255}. Too dark or too bright takes are rejected.`,
          `画面亮度（0 为全黑，255 为全白）必须保持在 ${brightness.min ?? 0} 到 ${brightness.max ?? 255} 之间。太暗或太亮的录制会被拒收。`,
        ),
      ],
      doList: [t("Add light, then re-calibrate, when the room gets darker.", "房间变暗时增加照明，然后重新校准。")],
      dontList: [t("Don't face bright windows or lamps.", "不要正对明亮的窗户或灯。")],
    });
    quiz.push(
      q(
        `${p.id}-dark`,
        t("The sun has set and the room is getting darker mid-shift.", "当班中太阳下山了，房间越来越暗。"),
        t("Switch on more light, then re-calibrate", "打开更多灯，然后重新校准"),
        [t("Keep recording, the camera adjusts", "继续录，摄像头会自动调整"), t("Point the camera at a lamp", "把摄像头对准灯")],
        t("Only more light fixes dark footage.", "只有增加照明才能解决画面太暗。"),
      ),
    );
  }
  const smooth = maxDropPct != null || maxGapMs != null;
  if (smooth) {
    // Smooth video is the station's job, not the operator's: no numbers to
    // learn, only what to report. New wording is English only.
    steps.push({
      title: t("If the video freezes", ""),
      body: [
        t(
          "If the picture freezes, stutters or anything else looks wrong during a take, tell your Lead: say what you were doing and when it happened.",
          "",
        ),
      ],
    });
    quiz.push(
      q(
        `${p.id}-freeze`,
        t("The picture in your glasses freezes for a moment during a take.", ""),
        t("Tell your Lead what you were doing and when it happened", ""),
        [t("Say nothing, it fixes itself", ""), t("Delete the take", "")],
        t("What you were doing and when is how the team finds the cause.", ""),
      ),
    );
  }
  if (calibrationMaxAgeH != null) {
    steps.push({
      title: t("Fresh calibration", "及时校准"),
      visual: { id: "calibration" },
      body: [
        t(
          `A calibration older than ${calibrationMaxAgeH} hours is flagged. Calibrate at the start of each shift and whenever the light changes.`,
          `超过 ${calibrationMaxAgeH} 小时的校准会被标记。每次当班开始和光线变化时都要校准。`,
        ),
      ],
    });
  }
  return {
    id: "picture",
    title: t("Picture quality", "画面质量"),
    summary: t("Brightness, calibration, and what to do if the video freezes.", ""),
    minutes: 2,
    // 2: frame-drop limits are no longer taught, only reporting a freeze.
    version: `2.${fingerprint([brightness, smooth, calibrationMaxAgeH])}`,
    steps,
    quiz,
  };
}

/** The course for one project, from its rules and its guide (if any). */
export function projectCourse(p: TrainingProject): Course {
  const guide = GUIDES[p.id]?.(p.rules || {}) ?? null;
  const lessons = [briefLesson(p, guide), lengthLesson(p), voiceLesson(p), handsLesson(p), pictureLesson(p)].filter(
    (l): l is Lesson => !!l,
  );
  return {
    id: `project:${p.id}`,
    kind: "project",
    projectId: p.id,
    title: t(p.name, p.name),
    summary: p.client
      ? t(`What ${p.client} needs from every take in ${p.name}.`, `${p.client} 对 ${p.name} 每一段录制的要求。`)
      : t(`The rules every ${p.name} take is checked against.`, `${p.name} 每一段录制要遵守的规则。`),
    lessons,
  };
}
