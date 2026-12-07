/**
 * Data quality: what Leads flag when they review real takes in Monitoring
 * (the feedback notes in _registry/feedback.json), grouped by theme and put in
 * plain words, plus how to vary takes. For everyone who records, whatever the
 * project; a project's own limits stay in its module (projects.ts).
 *
 * Sources: the feedback archive as of 2026-12-06 (four notes on Washing
 * Dishes takes: leaning on the table twice, a dark room twice, a clean-up
 * with nothing to clean, another person's legs in view), the station's
 * "Previous episode · initial frame" panel (ThothFE RecordingOverlay.jsx) and
 * the Wirestock rule "No repeats". Notes are summarised, never quoted or
 * attributed. When new themes come up in the archive, add a lesson; bump a
 * lesson's version when what it asks of people changes.
 */
import { t, type Course, type Lesson } from "./types";

const noLeaning: Lesson = {
  id: "no-leaning",
  title: t("Don't lean on the work surface", "不要倚靠工作台面"),
  summary: t("Keep your weight on your feet: a hand pressed on the table teaches the robot to push into it.", "重心放在脚上：手压在桌面上，会让机器人学会往台面上压。"),
  minutes: 3,
  version: "1",
  steps: [
    {
      title: t("What reviewers keep seeing", "审核人员经常看到的问题"),
      visual: { id: "quality-lean" },
      body: [
        t(
          "The note that comes up most: one hand pressed flat on the table, or the body resting against the counter, while the other hand does the work.",
          "最常见的反馈：一只手平压在桌面上，或者身体靠在台面上，另一只手在干活。",
        ),
        t(
          "The robot learns from your hands. It can't tell a hand that holds you up from a hand that does the task, so it learns to push into surfaces too. On a real robot, that is a collision.",
          "机器人从你的双手学习。它分不清哪只手是在撑住身体、哪只手是在做任务，所以也会学着往台面上压。换到真实的机器人上，这就是碰撞。",
        ),
      ],
      warn: t("Never lean on any surface: not with a hand, an arm, a hip or your body.", "任何时候都不要倚靠任何台面：手、手臂、胯部或身体都不行。"),
    },
    {
      title: t("What to do with your other hand", "另一只手怎么办"),
      doList: [
        t("Stand close enough to reach without leaning. Move your feet, not your weight.", "站到不用探身就能够到的位置。挪动脚步，而不是压上重心。"),
        t("Give the free hand a job: hold the plate, steady the bowl, pass the item across.", "让空着的手参与任务：拿住盘子、扶稳碗、把东西递过去。"),
        t("If it has nothing to do, keep it at your side or just above the work, not on it.", "如果它没事可做，就放在身体一侧或停在工作区上方，不要压在上面。"),
      ],
      dontList: [
        t("A palm flat on the table to hold yourself up while you wipe or wash.", "擦拭或清洗时用手掌平撑在桌面上支撑自己。"),
        t("Forearms, elbows or hips resting on the counter or the sink.", "前臂、手肘或胯部靠在台面或水槽上。"),
      ],
      tip: t("Holding an item steady is part of the task. Putting your weight on the surface is not.", "扶稳物品是任务的一部分。把身体重量压在台面上不是。"),
    },
  ],
  quiz: [
    {
      q: t("You're wiping a big table and can't reach the far side. What do you do?", "你在擦一张大桌子，够不到远端，怎么办？"),
      options: [
        t("Put one hand on the table and lean over", "一只手撑在桌上探身过去"),
        t("Walk round to the other side, or step closer", "走到另一边，或者走近一些"),
        t("Leave the far side", "远端就不擦了"),
      ],
      answer: 1,
      why: t("Move your feet. A hand used as a prop is learned as part of the task.", "挪动脚步。拿来撑身体的手，会被当成任务的一部分学下来。"),
    },
    {
      q: t("Why does leaning matter to the robot?", "为什么倚靠会影响机器人？"),
      options: [
        t("It makes the video darker", "会让视频变暗"),
        t("The robot copies it and pushes into surfaces: a collision on a real robot", "机器人会照着学，往台面上压：在真实机器人上就是碰撞"),
        t("It doesn't; it only looks untidy", "没影响，只是不好看"),
      ],
      answer: 1,
      why: t("That's why reviewers flag it every time.", "所以审核人员每次都会指出。"),
    },
    {
      q: t("Which of these is fine?", "下面哪种做法可以？"),
      options: [
        t("Left palm flat on the counter while the right hand scrubs", "左手手掌平压在台面上，右手刷洗"),
        t("Left hand holding the plate while the right hand scrubs it", "左手拿着盘子，右手刷洗"),
        t("Forearm resting on the edge of the sink", "前臂搭在水槽边上"),
      ],
      answer: 1,
      why: t("Holding the plate is part of the task; the other two are leaning.", "拿着盘子是任务的一部分；另外两种都是倚靠。"),
    },
  ],
};

const lightUp: Lesson = {
  id: "light-up",
  title: t("Turn the lights on", "把灯打开"),
  summary: t("A dark room is the other note that keeps coming back. Light the work area before the first take.", "房间太暗是另一个反复出现的反馈。第一段之前先把工作区照亮。"),
  minutes: 3,
  version: "1",
  steps: [
    {
      title: t("Too dark loses the details", "太暗会丢失细节"),
      visual: { id: "quality-dark" },
      body: [
        t(
          "Takes keep coming back with the same note: the room is too dark, turn on a light. In a dark picture your hands, the items and the dirt fade into the background, and hand tracking can lose your hands.",
          "录制反复收到同样的反馈：房间太暗，请开灯。画面暗了，你的手、物品和污渍都会融进背景里，手部追踪也可能跟丢你的手。",
        ),
        t(
          "The camera can only brighten a dark room by adding noise and blur. Calibration balances the light you have; it can't add more.",
          "摄像头只能靠增加噪点和模糊来提亮昏暗的房间。校准只能平衡现有的光线，不能增加光线。",
        ),
      ],
    },
    {
      title: t("Before the first take", "第一段之前"),
      doList: [
        t("Switch the room lights on, even in daytime, and a lamp near the work area if there is one.", "打开房间的灯（白天也要开），工作区附近有台灯的话也打开。"),
        t("Look at the picture in the glasses: the surface, the items and any dirt should be easy to see.", "看一下眼镜里的画面：台面、物品和污渍都应该清楚可见。"),
        t("If the light changes a lot (a lamp on, curtains open), calibrate again.", "光线变化较大时（开了台灯、拉开了窗帘），重新校准。"),
      ],
      dontList: [
        t("Record in a dark corner, or with only the light coming in from another room.", "在昏暗角落里录，或只靠隔壁房间透进来的光。"),
        t("Face a bright window or lamp: the rest of the picture goes dark.", "正对明亮的窗户或灯：画面其他部分会变暗。"),
      ],
      screen: [{ where: t("Glasses, as a take starts or during it", "眼镜画面，录制开始时或录制中"), text: t("Too dark to record well.", "光线太暗，录制效果不佳。") }],
      tip: t("If your project has brightness limits, its module shows them. Takes outside them are rejected.", "如果你的项目有亮度限制，项目课程里会写明。超出范围的录制会被拒收。"),
    },
  ],
  quiz: [
    {
      q: t("The picture looks dim, but you can just about make out the plate. What do you do?", "画面有点暗，但勉强能看清盘子。你怎么做？"),
      options: [
        t("Record anyway; calibration will fix it", "照样录，校准会解决"),
        t("Turn on the room light (and a lamp), then calibrate again", "打开房间的灯（和台灯），然后重新校准"),
        t("Move to a darker corner so the light is even", "换到更暗的角落，让光线均匀"),
      ],
      answer: 1,
      why: t("Calibration balances the light you have; it can't add light.", "校准只能平衡现有的光线，不能增加光线。"),
    },
    {
      q: t("It's daytime and the room has a window. Lights on?", "现在是白天，房间有窗户。要开灯吗？"),
      options: [
        t("No, daylight is enough", "不用，日光就够了"),
        t("Yes: switch the room lights on anyway, and don't face the window", "要：照样打开房间的灯，并且不要正对窗户"),
        t("Only if it's raining", "下雨才开"),
      ],
      answer: 1,
      why: t("Rooms look darker to the camera than to your eyes, and a bright window darkens everything else.", "在摄像头里，房间比肉眼看到的更暗；明亮的窗户还会让其他地方变暗。"),
    },
    {
      q: t("Which light is right?", "哪种光线是对的？"),
      options: [
        t("Even light over the whole work area", "整个工作区光线均匀"),
        t("One bright spot with dark all around it", "一处很亮，周围都暗"),
        t("Light only from behind you, so your shadow falls on the work", "只有身后的光，影子落在工作区上"),
      ],
      answer: 0,
      why: t("Even light: no dark corners, no glare.", "光线均匀：没有昏暗角落，也没有刺眼的光。"),
    },
  ],
};

const startEnd: Lesson = {
  id: "start-end",
  title: t("Show the mess, then the result", "先展示脏乱，再展示结果"),
  summary: t("A clean-up needs something visibly dirty or untidy to clean, so the robot learns what done looks like.", "清洁整理类任务要有明显的脏乱可以处理，机器人才能学会“完成”是什么样子。"),
  minutes: 3,
  version: "1",
  steps: [
    {
      title: t("Nothing to clean, nothing to learn", "没有可清理的，就没有可学的"),
      visual: { id: "quality-mess" },
      body: [
        t(
          "Reviewers flagged clean-up takes where the table was already clean before the work began.",
          "审核人员指出过一些清洁类录制：开始之前桌子就已经是干净的。",
        ),
        t(
          "From a clean-up the robot learns two things: what the start looks like (the mess) and what success looks like (the result). Wiping a clean table shows neither.",
          "机器人从清洁任务中学两件事：开始是什么样（脏乱），成功是什么样（结果）。擦一张干净的桌子，两样都学不到。",
        ),
      ],
    },
    {
      title: t("Set up a real start", "布置一个真实的开始状态"),
      doList: [
        t("Before Record, set up the mess the task is about: crumbs or a spill on the table, dishes with food left on them, items scattered to tidy.", "按录制之前，先布置好任务要处理的脏乱：桌上的碎屑或洒出的水、留有食物残渣的碗碟、需要整理的散乱物品。"),
        t("Show it for a moment at the start, then clean or tidy until it's clearly done.", "开始时先展示一下，然后清洁或整理，直到明显完成。"),
        t("Show the finished result for a few seconds before you stop.", "停止之前，把完成的结果展示几秒钟。"),
      ],
      dontList: [
        t("Wipe a surface that is already clean.", "擦一个本来就干净的台面。"),
        t("Start halfway through, or stop before the job is finished.", "从一半开始录，或活没干完就停。"),
      ],
      tip: t("Ask your Lead what's fine to use for the mess at your site.", "布置脏乱时可以用什么，问一下你的主管。"),
    },
  ],
  quiz: [
    {
      q: t("You're about to record “Wiping the table”, and the table is already clean. What do you do?", "你准备录“擦桌子”，但桌子已经是干净的。你怎么做？"),
      options: [
        t("Record it anyway", "照样录"),
        t("Set up a visible mess first (crumbs, a spill), show it, then clean it", "先布置明显的脏乱（碎屑、洒出的水），展示一下，再清理"),
        t("Pick another task without telling anyone", "不告诉任何人，换个任务"),
      ],
      answer: 1,
      why: t("The robot needs to see the start and what success looks like.", "机器人需要看到开始状态，以及成功是什么样子。"),
    },
    {
      q: t("What should the end of a clean-up take show?", "清洁类录制的结尾应该展示什么？"),
      options: [
        t("Nothing: stop as soon as you put the cloth down", "什么都不用：抹布一放下就停"),
        t("The clean, finished result for a few seconds", "干净的完成结果，展示几秒钟"),
        t("The next task", "下一个任务"),
      ],
      answer: 1,
      why: t("The end state shows the robot what done means.", "结束状态告诉机器人什么叫“完成”。"),
    },
    {
      q: t("Why does a clean-up take need a visible mess?", "为什么清洁类录制要有明显的脏乱？"),
      options: [
        t("To make the take longer", "为了让录制更长"),
        t("So the robot learns the start, the end and what success means", "让机器人学会开始状态、结束状态以及什么是成功"),
        t("It doesn't", "不需要"),
      ],
      answer: 1,
      why: t("Without a mess there is no change for the robot to learn from.", "没有脏乱，就没有变化可供机器人学习。"),
    },
  ],
};

const otherPeople: Lesson = {
  id: "other-people",
  title: t("Keep other people out of the shot", "不要让其他人入镜"),
  summary: t("Work where nobody else is in view. Someone's legs at the edge for a moment is the most a reviewer lets pass.", "在没有其他人的地方工作。别人的腿在画面边缘一闪而过，是审核所能接受的极限。"),
  minutes: 3,
  version: "1",
  steps: [
    {
      title: t("What reviewers flagged", "审核人员指出的问题"),
      visual: { id: "quality-people" },
      body: [
        t(
          "A take was flagged because someone else sat at the table while it was recorded: their legs stayed in view for a long time.",
          "有一段录制被指出问题：录制时另一个人坐在桌旁，他们的腿长时间出现在画面里。",
        ),
        t(
          "The aim is nobody in view. Someone's legs crossing the edge of the picture for a moment is tolerated. A person in view for longer, or any face, is not.",
          "目标是画面里没有其他人。别人的腿在画面边缘短暂经过可以容忍。有人长时间出现在画面里，或者出现任何人脸，都不行。",
        ),
      ],
    },
    {
      title: t("Before and during the take", "录制前和录制中"),
      doList: [
        t("Pick a spot where nobody sits or walks, and ask others to keep clear while you record.", "选一个没人坐、没人走动的位置；录制时请其他人避开。"),
        t("Face away from where people come and go.", "背对有人来往的方向。"),
        t("If someone stays in view, stop the take and tell your Lead the task and time.", "如果有人一直在画面里，停止录制，把任务和时间告诉主管。"),
      ],
      dontList: [
        t("Record at a table where someone else is sitting.", "在有别人坐着的桌子旁录制。"),
        t("Let other people's hands into the work area.", "让别人的手进入工作区域。"),
      ],
      tip: t("Your project can be stricter than this: its module says who may appear.", "你的项目可能要求更严格：项目课程里写明了谁可以入镜。"),
    },
  ],
  quiz: [
    {
      q: t("A colleague sits down at your table to eat while you record. What do you do?", "录制时，一位同事坐到你的桌旁吃饭。你怎么做？"),
      options: [
        t("Keep going: it's only their legs", "继续录：只是腿而已"),
        t("Ask them to move, or stop and move yourself; if they were in view for long, tell your Lead the time", "请他们挪开，或停下来自己换地方；如果他们在画面里待了很久，把时间告诉主管"),
        t("Keep them in the corner of the picture", "让他们待在画面角落里"),
      ],
      answer: 1,
      why: t("A person in view for long gets the take flagged.", "有人长时间在画面里，这段录制就会被指出问题。"),
    },
    {
      q: t("Someone walks past and their legs cross the edge of the picture for a second.", "有人路过，腿在画面边缘出现了一秒钟。"),
      options: [t("That's tolerated: keep going", "可以容忍：继续录"), t("Cancel & discard the take", "取消并丢弃这一段"), t("Call your Lead straight away", "立刻打电话给主管")],
      answer: 0,
      why: t("A moment at the edge passes; never for long, never a face.", "在边缘一闪而过可以；不能时间长，不能出现人脸。"),
    },
    {
      q: t("Which way should you face while you record?", "录制时你应该朝哪个方向？"),
      options: [
        t("Towards the door, so you see who comes in", "朝着门，能看到谁进来"),
        t("Away from where people walk", "背对有人走动的地方"),
        t("It doesn't matter", "无所谓"),
      ],
      answer: 1,
      why: t("What you face is what the camera sees.", "你朝哪里，摄像头就拍哪里。"),
    },
  ],
};

const varyTakes: Lesson = {
  id: "vary-takes",
  title: t("Make every take different", "每一段都要有变化"),
  summary: t(
    "Check the first frame of the station's last take, then change something: how you do it, where things are, the light or the surface.",
    "在工作站上看一眼上一段的首帧，然后做出改变：做法、物品位置、光线或台面。",
  ),
  minutes: 4,
  version: "1",
  steps: [
    {
      title: t("Near-duplicates add little", "几乎一样的录制价值很小"),
      visual: { id: "variety-compare" },
      body: [
        t(
          "A robot learns a task from many takes that each look a bit different. Ten takes of the same plates in the same places under the same light teach it about as much as one.",
          "机器人要从许多各有不同的录制中学会一个任务。同样的盘子、同样的位置、同样的光线，录十段教给它的和录一段差不多。",
        ),
        t("Variety is what lets it cope with a kitchen it has never seen.", "正是这些变化，让它能应付从没见过的厨房。"),
      ],
      tip: t(
        "Wirestock's rules say the same: “Don't record the same thing again just to fill time.”",
        "Wirestock 的规则也这样要求：“不要为了凑时间把同样的内容再录一遍。”",
      ),
    },
    {
      title: t("Look at the previous episode", "看一眼上一段"),
      visual: { id: "variety-prev" },
      body: [
        t(
          "While the station waits for your next take, the glasses show the first frame of the last take in the top right corner. That is how your last take started.",
          "工作站等待下一段时，眼镜画面右上角会显示上一段的第一帧，也就是上一段开始时的样子。",
        ),
        t("Before you start, compare it with what you see now. If it looks the same, change something first.", "开始之前，把它和你现在看到的画面比一比。如果看起来一样，先改变点什么。"),
      ],
      screen: [{ where: t("Glasses, top right, between takes", "眼镜画面右上角，两段之间"), text: t("Previous episode · initial frame", "上一条录制 · 首帧") }],
    },
    {
      title: t("Change at least one thing", "至少改变一样"),
      visual: { id: "variety-axes" },
      bullets: [
        t("How you do it: the order of the steps (where the task allows it), which hand leads, your pace, your grip.", "做法：步骤顺序（任务允许时）、哪只手主导、速度、握法。"),
        t("Where things are: move the items, add or swap some, arrange them differently.", "物品位置：挪动物品、增加或更换一些、换一种摆法。"),
        t("The light: ceiling light, a lamp, daylight from another side. Always well lit, never dark.", "光线：顶灯、台灯、另一侧的日光。始终要明亮，不能暗。"),
        t("The surface: another table, cloth, board or background, with a different colour or texture.", "台面：换一张桌子、桌布、案板或背景，换个颜色或纹理。"),
      ],
      tip: t("If the task card gives the steps in a fixed order, keep the order and vary something else.", "如果任务卡片规定了步骤顺序，就按顺序做，改变其他方面。"),
      warn: t("Variety never breaks a rule: stay well lit, keep your hands in view and stay on the selected task.", "变化不能违反规则：保持光线充足、双手在画面内、不偏离所选任务。"),
    },
  ],
  quiz: [
    {
      q: t("The previous episode's first frame looks just like your table does now. What do you do?", "上一段的首帧和你现在的桌面看起来一模一样。你怎么做？"),
      options: [
        t("Start: it's a new take anyway", "直接开始：反正是新的一段"),
        t("Change something first: move the items, swap the cloth, change the light or how you'll do it", "先改变点什么：挪动物品、换块抹布、换个光线或换种做法"),
        t("Cancel the previous take", "取消上一段"),
      ],
      answer: 1,
      why: t("A take that repeats the last one adds little to the dataset.", "和上一段重复的录制，对数据集的价值很小。"),
    },
    {
      q: t("Which two takes are worth more?", "哪两段录制更有价值？"),
      options: [
        t("Same plates, same places, same light, same order", "同样的盘子、同样的位置、同样的光线、同样的顺序"),
        t("Plates moved, a different cloth, the other hand leading", "盘子换了位置、换了块抹布、换另一只手主导"),
        t("Both are worth the same", "两者价值一样"),
      ],
      answer: 1,
      why: t("Each difference teaches the robot something new.", "每一处不同都能教给机器人新的东西。"),
    },
    {
      q: t("You want different light for this take. Which is fine?", "这一段你想换个光线。哪种可以？"),
      options: [
        t("Switch the room light off", "把房间的灯关掉"),
        t("A lamp from the other side, with the work area still well lit", "从另一侧打台灯，工作区仍然明亮"),
        t("Turn to face the window", "转身正对窗户"),
      ],
      answer: 1,
      why: t("Vary the light, but never into darkness or glare.", "可以换光线，但不能变暗，也不能刺眼。"),
    },
  ],
};

export const QUALITY: Course = {
  id: "quality",
  kind: "core",
  title: t("Data quality", "数据质量"),
  summary: t(
    "What Leads flag most when they review real takes, and how to fix it. Then how to make each take different from the last.",
    "主管审核真实录制时最常指出的问题，以及如何改正。还有如何让每一段都和上一段不同。",
  ),
  lessons: [noLeaning, lightUp, startEnd, otherPeople, varyTakes],
};
