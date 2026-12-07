/**
 * Recording basics: the course every person in Staff works through.
 *
 * Sources: the station SOP (EgocentricRecordingPipeline/docs/station-sop.md),
 * the Wirestock recording rules (OperatorRules, EN and ZH) and the station UI
 * itself (ThothAI_FRONTEND: its English and Chinese strings are quoted as the
 * screens show them). Keep the quotes in step with the station UI.
 *
 * Bump a lesson's `version` when what it tells people changes (not for a
 * typo): everyone who passed the old one is asked to review it.
 */
import { t, type Course, type Lesson } from "./types";

const yourStation: Lesson = {
  id: "your-station",
  title: t("Your station", "认识工作站"),
  summary: t("What each part does, how they connect, and the checks before a shift.", "每个部件的作用、连接方式，以及当班前的检查。"),
  minutes: 4,
  version: "1",
  steps: [
    {
      title: t("The parts you wear", "你佩戴的部件"),
      visual: { id: "station" },
      body: [
        t(
          "A station (also called a rig) is two small computers carried as one unit, plus a head-mounted camera and your screens.",
          "一套工作站（也叫 rig）由两台作为一个整体佩戴的小电脑、一个头戴摄像头和你的屏幕组成。",
        ),
      ],
      bullets: [
        t("Camera (ZED X Mini) on the head mount: records stereo video, 1920×1080 at 60 frames a second.", "摄像头（ZED X Mini）装在头戴支架上：录制双目视频，1920×1080，每秒 60 帧。"),
        t("Glasses (XREAL): your main screen. Task, live view and recording controls.", "眼镜（XREAL）：你的主屏幕，显示任务、实时画面和录制控制。"),
        t("Back screen (5-inch touch panel): faces outward. For logging in, and so your Lead can see the station's status.", "背屏（5 英寸触摸屏）：朝外。用于登录，也方便主管查看工作站状态。"),
        t("Recorder (“ZED box”): records each take and uploads it. It has no screen.", "录制设备（“ZED 盒子”）：录制每一段并上传。它没有屏幕。"),
        t("Operator device (“LattePanda”): runs both screens, the microphone and the Wi-Fi, and finishes encoding each take.", "操作设备（“LattePanda”）：运行两块屏幕、麦克风和 Wi-Fi，并完成每一段视频的编码。"),
        t("Microphone, pedal or clicker, and a 98 Wh battery that powers both computers.", "麦克风、脚踏板或翻页器，以及给两台电脑供电的 98 Wh 电池。"),
      ],
    },
    {
      title: t("How the parts connect", "部件怎样连接"),
      visual: { id: "data-path" },
      body: [
        t(
          "The two computers are joined by a short network cable, the rig cable. The operator device joins the venue Wi-Fi and shares it with the recorder.",
          "两台电脑之间用一根短网线（rig 线）连接。操作设备连接场地 Wi-Fi，并把网络共享给录制设备。",
        ),
        t(
          "If the operator device is off, the glasses and the back screen are both blank and the recorder has no internet.",
          "如果操作设备没开，眼镜和背屏都会黑屏，录制设备也没有网络。",
        ),
      ],
      warn: t(
        "The camera is found only when the station powers on. If its cable comes loose, tell your Lead: it is reseated while the station is idle, then the station is restarted.",
        "摄像头只在工作站开机时被识别。如果摄像头线松了，请告诉主管：在工作站空闲时重新插好，然后重启工作站。",
      ),
    },
    {
      title: t("Before the shift", "当班前"),
      bullets: [
        t("Start every shift with a fully charged battery.", "每次当班都用充满电的电池开始。"),
        t("With the station off, check the cables: camera into the recorder, rig cable between the two boxes, glasses in the operator device's USB-C port, back screen cables, microphone in the audio jack.", "在关机状态下检查线缆：摄像头线插在录制设备上，rig 线连接两个盒子，眼镜插在操作设备的 USB-C 口，背屏线缆，麦克风插在音频口。"),
        t("Power on by connecting the battery. Both computers start by themselves.", "接上电池即开机，两台电脑会自动启动。"),
        t("Within a few minutes the back screen shows the station name and a keypad, and the glasses show the operator screen.", "几分钟内，背屏会显示工作站名称和数字键盘，眼镜会显示操作界面。"),
      ],
      doList: [t("Tell your Lead about any red warning before you record.", "录制前如有红色警告，先告诉主管。")],
      dontList: [
        t("Don't plug the venue's network cable into the recorder.", "不要把场地的网线插到录制设备上。"),
        t("Don't change camera settings.", "不要更改摄像头设置。"),
      ],
    },
  ],
  quiz: [
    {
      q: t("The glasses and the back screen are both blank. Which part is most likely off?", "眼镜和背屏都黑屏了。最可能是哪个部件没开？"),
      options: [t("The camera", "摄像头"), t("The operator device (LattePanda)", "操作设备（LattePanda）"), t("The microphone", "麦克风")],
      answer: 1,
      why: t("The operator device runs both screens and the Wi-Fi. When it is off, both screens are blank.", "操作设备负责两块屏幕和 Wi-Fi。它没开时，两块屏幕都会黑屏。"),
    },
    {
      q: t("The camera cable came loose while the station was on. What do you do?", "工作站开着的时候摄像头线松了，你怎么做？"),
      options: [
        t("Push it back in and keep recording", "插回去继续录"),
        t("Tell your Lead: reseat it while idle, then restart the station", "告诉主管：在空闲时插好，然后重启工作站"),
        t("Pull the battery at once, even mid-take", "立刻拔掉电池，即使正在录制"),
      ],
      answer: 1,
      why: t("The camera is found only at power-on, and the station is only restarted while idle.", "摄像头只在开机时被识别，而且只能在空闲时重启工作站。"),
    },
    {
      q: t("How do you switch the station on?", "怎样打开工作站？"),
      options: [t("A button on the glasses", "按眼镜上的按钮"), t("Connect the battery", "接上电池"), t("Log in on the back screen", "在背屏上登录")],
      answer: 1,
      why: t("Connecting the battery starts both computers.", "接上电池，两台电脑就会启动。"),
    },
  ],
};

const startShift: Lesson = {
  id: "start-shift",
  title: t("Starting and ending a shift", "开始和结束当班"),
  summary: t("Log in with your staff code, check the station, and end the shift properly.", "用员工码登录、检查工作站、正确结束当班。"),
  minutes: 4,
  version: "1",
  steps: [
    {
      title: t("Log in with your staff code", "用员工码登录"),
      visual: { id: "keypad" },
      body: [
        t(
          "You have a staff ID (for example MY-001) and a 4-digit staff code. Type the code on the back screen keypad: it sends itself after the 4th digit.",
          "你有一个员工编号（例如 MY-001）和一个 4 位员工码。在背屏键盘上输入员工码，输入第 4 位后会自动提交。",
        ),
        t(
          "The station records nothing until someone is logged in, and every take carries the name of who is logged in.",
          "没有人登录时工作站不会录制，每一段录制都会记上当前登录人的名字。",
        ),
      ],
      screen: [
        { where: t("Back screen", "背屏"), text: t("Enter your staff code to start", "输入员工码开始") },
        { where: t("Glasses", "眼镜"), text: t("Nobody on shift", "无人当班") },
      ],
      tip: t(
        "If the back screen doesn't work, the same keypad is in the glasses, in the Operator card.",
        "如果背屏不能用，眼镜里的“操作员”卡片中也有同样的键盘。",
      ),
    },
    {
      title: t("Wrong codes, and a station still starting", "输错员工码，以及工作站还在启动"),
      bullets: [
        t("After several wrong codes the keypad locks for about a minute, longer if it happens again.", "连续输错几次后，键盘会锁定约一分钟，再次发生会锁得更久。"),
        t("If the recorder is still starting, your code is kept and you are logged in as soon as it answers.", "如果录制设备还在启动，员工码会先保存，录制设备一响应就会自动登录。"),
      ],
      screen: [
        { where: t("Locked", "锁定"), text: t("Keypad locked · 42s", "键盘已锁定 · 42 秒") },
        { where: t("Recorder starting", "录制设备启动中"), text: t("Code saved · you are logged in as soon as the ZED box answers", "员工码已保存 · ZED 盒子响应后即自动登录") },
      ],
      dontList: [
        t("Never share your code or write it on the station.", "不要把员工码告诉别人，也不要写在工作站上。"),
        t("Never record under someone else's code: their name goes on your takes.", "不要用别人的员工码录制：你的录制会记在别人名下。"),
      ],
    },
    {
      title: t("Check before you record", "录制前检查"),
      bullets: [
        t("Your name shows in the Operator card: “MY-001 · Logged in with staff code”.", "“操作员”卡片显示你的名字：“MY-001 · 已用员工码登录”。"),
        t("The task in the glasses is the one you are really going to do.", "眼镜里的任务就是你实际要做的任务。"),
        t("The site shows where you are.", "地点显示的是你所在的地方。"),
        t("Status: camera connected, microphone ready (when audio is on), no red warnings.", "状态：摄像头已连接，麦克风就绪（开启音频时），没有红色警告。"),
      ],
      tip: t("Your staff ID also signs you in to egodash with your own password, for My performance and this training.", "你的员工编号也可以用你自己的密码登录 egodash，查看“我的表现”和本培训。"),
    },
    {
      title: t("Ending your shift", "结束当班"),
      visual: { id: "end-shift" },
      body: [
        t(
          "Stop your last take and wait for its report. Then hold End shift on the back screen for about 1.5 seconds, or press End shift in the glasses twice (within 4 seconds).",
          "停止最后一段录制，等报告出来。然后在背屏上长按“结束当班”约 1.5 秒，或在眼镜里 4 秒内按两次“结束当班”。",
        ),
        t("You can't end the shift while a take is recording.", "正在录制时不能结束当班。"),
      ],
      screen: [
        { where: t("Back screen", "背屏"), text: t("Hold to end shift", "长按结束当班") },
        { where: t("Glasses", "眼镜"), text: t("Click again to end shift", "再按一次结束当班") },
      ],
    },
  ],
  quiz: [
    {
      q: t("Where can you enter your staff code?", "在哪里可以输入员工码？"),
      options: [t("Only on the back screen", "只能在背屏上"), t("On the back screen, or in the glasses' Operator card", "在背屏上，或在眼镜的“操作员”卡片里"), t("On the egodash website", "在 egodash 网站上")],
      answer: 1,
      why: t("Both screens have the keypad; the glasses one is the fallback when the back screen fails.", "两块屏幕都有键盘；背屏坏了时可以用眼镜里的。"),
    },
    {
      q: t("The screen says “Code saved · you are logged in as soon as the ZED box answers”. What does it mean?", "屏幕显示“员工码已保存 · ZED 盒子响应后即自动登录”，这是什么意思？"),
      options: [t("Your code was wrong", "员工码错了"), t("The recorder is still starting; you will be logged in when it answers", "录制设备还在启动，响应后你就会自动登录"), t("Restart the station", "需要重启工作站")],
      answer: 1,
      why: t("Nothing to do: wait a minute while the recorder starts.", "不需要做什么：等录制设备启动一分钟即可。"),
    },
    {
      q: t("A coworker forgot their staff code. What do you do?", "同事忘了自己的员工码，你怎么做？"),
      options: [
        t("Let them record under your code", "让他用你的员工码录制"),
        t("Ask your Lead to look up or replace their code", "请主管查询或重新发放他的员工码"),
        t("Write your code on the station for them", "把你的员工码写在工作站上给他用"),
      ],
      answer: 1,
      why: t("Every take carries the name of whoever is logged in. Leads see and replace codes in Data operations, Staff.", "每一段录制都记着登录人的名字。主管可以在“数据运营 › 员工”里查看和重新发放员工码。"),
    },
  ],
};

const calibration: Lesson = {
  id: "calibration",
  title: t("Exposure calibration", "曝光校准"),
  summary: t("Teach the camera your brightest and darkest areas before recording a task.", "录制一项任务前，让摄像头了解工作区域最亮和最暗的地方。"),
  minutes: 3,
  version: "1",
  steps: [
    {
      title: t("Why calibrate", "为什么要校准"),
      visual: { id: "light" },
      body: [
        t(
          "The camera has to see well both in the brightest and in the darkest part of where you work. Calibration measures them once, so the picture stays balanced as you move around.",
          "摄像头需要在工作区域最亮和最暗的地方都看得清楚。校准会测量一次，让你走动时画面亮度保持平衡。",
        ),
        t("Calibration belongs to the task. Recording is blocked until the current task is calibrated.", "校准是按任务进行的。当前任务没有校准之前不能录制。"),
      ],
      screen: [
        { where: t("Record button", "录制按钮"), text: t("Calibrate & Record", "校准并录制") },
        { where: t("Task chip", "任务标签"), text: t("Needs calibration", "需要校准") },
      ],
    },
    {
      title: t("Three captures", "三次采样"),
      visual: { id: "calibration" },
      body: [
        t(
          "Press Record. The wizard asks for a few areas, usually the brightest area, a typical working area and the darkest area. Point the camera at each one, hold your head still, and press the pedal (or hold the gesture for 2 s) to capture.",
          "按“录制”，向导会让你依次对准几个区域，通常是最亮的区域、常用的工作区域和最暗的区域。对准后头部保持不动，踩踏板（或保持手势 2 秒）进行采样。",
        ),
      ],
      screen: [
        { where: t("Wizard", "向导"), text: t("Step 1 of 3", "第 1 步，共 3 步") },
        { where: t("While measuring", "测量时"), text: t("Hold steady — measuring…", "请保持稳定——正在测量…") },
      ],
      tip: t("On the darkest step the preview may look brighter than real life. That's expected.", "在最暗区域这一步，预览画面可能比实际更亮，这是正常的。"),
    },
    {
      title: t("Save, and when to do it again", "保存，以及什么时候重新校准"),
      bullets: [
        t("When all areas are captured, press “Save & finish”. The recording view opens.", "全部区域采样后，按“保存并完成”，录制界面会打开。"),
        t("Do it again for each new task (a paired “opposite” task keeps it).", "每换一个新任务都要重新校准（配对的“反向任务”可以沿用）。"),
        t("Re-calibrate (⚙ Re-calibrate) when the light changes: a lamp goes on or off, the sun moves, you go to another room.", "光线变化时要重新校准（⚙ 重新校准）：开关灯、阳光变化、换到别的房间。"),
        t("If the station says “Too dark to record well”, add light first.", "如果工作站提示“太暗，无法录好”，先增加照明。"),
      ],
      dontList: [
        t("Don't use a window or a lamp as your “typical” area.", "不要把窗户或灯当作“常用工作区域”。"),
        t("Don't move your head while a capture is measuring.", "采样测量时不要转动头部。"),
      ],
    },
  ],
  quiz: [
    {
      q: t("When must you calibrate?", "什么时候必须校准？"),
      options: [t("Once a week", "每周一次"), t("For each new task, and again when the light changes", "每个新任务都要校准，光线变化时再校准"), t("Only when a Lead asks", "只在主管要求时")],
      answer: 1,
      why: t("Calibration is per task, and it is only right for the light it was measured in.", "校准按任务进行，而且只适用于测量时的光线。"),
    },
    {
      q: t("On the “darkest area” step, where do you point the camera?", "在“最暗区域”这一步，摄像头对准哪里？"),
      options: [t("At the darkest part of the area you will really work in", "对准你实际工作区域里最暗的地方"), t("At a lamp, so the picture is bright", "对准灯，让画面亮一些"), t("Anywhere, it doesn't matter", "随便哪里都行")],
      answer: 0,
      why: t("The station builds its exposure range from what you show it.", "工作站根据你对准的画面来设定曝光范围。"),
    },
    {
      q: t("The station says “Too dark to record well.” What do you do?", "工作站提示“太暗，无法录好”，你怎么做？"),
      options: [t("Record anyway", "照样录"), t("Add light (a lamp, a brighter spot), then re-calibrate", "增加照明（开灯或换到亮一点的地方），再重新校准"), t("Cover and uncover the camera", "把摄像头遮住再打开")],
      answer: 1,
      why: t("Dark footage is rejected; more light fixes it, the camera can't.", "画面太暗会被拒收；只有增加照明才能解决，摄像头本身解决不了。"),
    },
  ],
};

const chooseTask: Lesson = {
  id: "choose-task",
  title: t("Choosing the task", "选择任务"),
  summary: t("Projects, assigned tasks, the steps to follow, and TEST for practice.", "项目、分配的任务、要遵循的步骤，以及用于练习的 TEST。"),
  minutes: 3,
  version: "1",
  steps: [
    {
      title: t("Project and task", "项目和任务"),
      visual: { id: "task-card" },
      body: [
        t(
          "Every take is filed under a project (for example Wirestock MY) and a task (for example Washing Dishes). Your Lead usually assigns them on the dashboard. The station then shows 🔒 and you can't pick another one.",
          "每一段录制都归在一个项目（例如 Wirestock MY）和一个任务（例如“洗碗”）下。通常由主管在后台分配，工作站会显示 🔒，你不能另选。",
        ),
      ],
      screen: [
        { where: t("Task card", "任务卡片"), text: t("🔒 Assigned", "🔒 已分配") },
        { where: t("Project", "项目"), text: t("Set by Data operations", "由数据运营设置") },
      ],
    },
    {
      title: t("Read “Steps” and “Watch out for”", "阅读“步骤”和“注意事项”"),
      bullets: [
        t("Open “Steps” and “Watch out for” in the task card before your first take.", "第一次录制前，打开任务卡片里的“步骤”和“注意事项”。"),
        t("Follow the steps. “Watch out for” lists what makes a take unusable.", "按步骤做。“注意事项”列出了会让录制作废的情况。"),
        t("If the task is wrong for what you are doing, ask your Lead to change the assignment.", "如果任务和你要做的不一致，请主管修改分配。"),
      ],
      tip: t("To find a task yourself, search in English, 中文 or pinyin, or use 🎤 voice search.", "自己找任务时，可以用英文、中文或拼音搜索，或用 🎤 语音搜索。"),
    },
    {
      title: t("One task per take, TEST for practice", "一段只录一个任务，练习用 TEST"),
      body: [
        t(
          "Select the task that matches what you will really do. If you switch to a different task, stop and start a new take. Practice and test takes go under the TEST task only.",
          "选择与你实际要做的事情一致的任务。要换成另一项任务时，先停止，再开始新的一段。练习和测试只能选 TEST 任务。",
        ),
      ],
      doList: [t("Practise the pedal and the gesture under TEST.", "在 TEST 下练习脚踏板和手势。")],
      dontList: [
        t("Don't record one task under another task's name.", "不要把一个任务录在另一个任务名下。"),
        t("Don't record practice under a real task.", "不要在真实任务下录练习。"),
      ],
    },
  ],
  quiz: [
    {
      q: t("You want to try the gesture a few times before real work. Which task?", "正式开始前，你想先试几次手势，选哪个任务？"),
      options: [t("The assigned task", "分配的任务"), t("TEST", "TEST"), t("Any task", "随便哪个")],
      answer: 1,
      why: t("Practice under a real task ends up in the client's data.", "在真实任务下练习会混进客户的数据。"),
    },
    {
      q: t("Halfway through washing dishes you start wiping the table, a different task. What do you do?", "洗碗洗到一半，你开始擦桌子（另一个任务），怎么做？"),
      options: [t("Keep recording", "继续录"), t("Stop, choose the other task, start a new take", "停止，选择另一个任务，再开始新的一段"), t("Cancel the take", "取消这一段")],
      answer: 1,
      why: t("One take is one task. Stop (never Cancel) keeps the dishwashing you already recorded.", "一段只录一个任务。按停止（不要取消）可以保留已经录好的洗碗部分。"),
    },
    {
      q: t("The station shows a 🔒 task that is wrong for what you are doing.", "工作站显示的 🔒 任务和你要做的不一致。"),
      options: [t("Record it anyway", "照样录"), t("Ask your Lead to change the assignment", "请主管修改分配"), t("Restart the station", "重启工作站")],
      answer: 1,
      why: t("A locked task can only be changed on the dashboard.", "锁定的任务只能在后台修改。"),
    },
  ],
};

const recordTake: Lesson = {
  id: "record-take",
  title: t("Recording a take", "录制一段视频"),
  summary: t("Pedal or 🤟 gesture, the mic check, both hands in the box, countdown.", "脚踏板或 🤟 手势、麦克风检查、双手进入框内、倒计时。"),
  minutes: 5,
  version: "1",
  steps: [
    {
      title: t("Open the recording view", "打开录制界面"),
      visual: { id: "countdown" },
      body: [
        t(
          "Press the pedal (or Record) to open the recording view. On each screen the pedal does the main thing: start, stop, new session.",
          "踩踏板（或按“录制”）打开录制界面。每个画面里，踏板都执行主要操作：开始、停止、新的一段。",
        ),
        t(
          "The station warms up the camera, counts down out loud and says “Recording started”. The spoken prompts are in English. A red frame and REC with a timer show that it is recording.",
          "工作站会预热摄像头、大声倒数，然后说“Recording started”（语音提示为英文）。红色边框和带计时的 REC 表示正在录制。",
        ),
      ],
      screen: [{ where: t("Ready screen", "准备画面"), text: t("● Press Pedal to Start recording", "● 踩下踏板开始录制") }],
    },
    {
      title: t("Mic check, when audio is on", "麦克风检查（开启音频时）"),
      visual: { id: "mic-check" },
      body: [
        t(
          "Say the line shown, in your normal voice, for about 4 seconds. A pass lasts 10 minutes, so back-to-back takes don't repeat it.",
          "用正常音量读出屏幕上的句子，约 4 秒。通过后 10 分钟内有效，连续录制不用重复。",
        ),
        t("If it fails, clip the mic closer to your mouth (upper chest, pointing up) and try again.", "如果没通过，把麦克风夹得离嘴更近（上胸口，朝上），再试一次。"),
      ],
      screen: [{ where: t("Mic check", "麦克风检查"), text: t("Testing, one, two, three. This is my recording.", "Testing, one, two, three. This is my recording.") }],
      tip: t("When audio is off for your station or project, there is no mic check.", "工作站或项目关闭音频时，没有麦克风检查。"),
    },
    {
      title: t("Both hands in the green box", "双手放进绿色框内"),
      visual: { id: "hands-gate" },
      body: [
        t(
          "The take starts only when both hands are inside the green box in the middle of the view.",
          "只有双手都在画面中间的绿色框内时，录制才会开始。",
        ),
      ],
      screen: [
        { where: t("Not yet", "还不行"), text: t("Center both hands in the green box to enable start", "把双手放到绿色框中央才能开始") },
        { where: t("Ready", "就绪"), text: t("Both hands centered — ready to start", "双手已居中——可以开始") },
      ],
    },
    {
      title: t("Start and stop with the 🤟 gesture", "用 🤟 手势开始和停止"),
      visual: { id: "gesture" },
      body: [
        t(
          "Instead of the pedal you can use a hand sign: thumb, index finger and little finger out, middle and ring fingers folded (🤟). Hold it in front of the camera for 2 seconds while a ring fills up. It does exactly what a pedal press does.",
          "除了踏板，也可以用手势：伸出拇指、食指和小指，弯起中指和无名指（🤟）。在摄像头前保持 2 秒，圆环填满即触发，效果和踩一下踏板完全一样。",
        ),
        t("First choose “✋ Hand gesture” in the Interaction switch.", "先在“交互方式”里选择“✋ 手势”。"),
      ],
      screen: [{ where: t("Gesture ring", "手势圆环"), text: t("Hold 2s…", "保持 2 秒…") }],
      practice: t("Try the gesture and the green box in the practice station.", "在练习工作站里试试手势和绿色框。"),
    },
  ],
  quiz: [
    {
      q: t("How long do you hold the 🤟 sign?", "🤟 手势要保持多久？"),
      options: [t("A quick flash", "闪一下就行"), t("2 seconds", "2 秒"), t("10 seconds", "10 秒")],
      answer: 1,
      why: t("Two seconds, so a passing hand shape never starts or stops a take by accident.", "2 秒，这样手在动作中偶然摆出的形状不会误触发。"),
    },
    {
      q: t("The take won't start. What is the most likely reason?", "录制无法开始，最可能是什么原因？"),
      options: [t("Both hands aren't inside the green box", "双手没有都在绿色框内"), t("The battery is full", "电池满了"), t("The take is too short", "这段太短")],
      answer: 0,
      why: t("Start waits for both hands in the middle of the view.", "开始录制需要双手都在画面中央。"),
    },
    {
      q: t("How long does a passed mic check last?", "麦克风检查通过后有效多久？"),
      options: [t("One take", "一段"), t("10 minutes", "10 分钟"), t("The whole shift", "整个当班")],
      answer: 1,
      why: t("After 10 minutes the next take checks the mic again.", "超过 10 分钟后，下一段会再次检查麦克风。"),
    },
  ],
};

const handsMotion: Lesson = {
  id: "hands-motion",
  title: t("Hands in frame, head slow", "双手入镜，头部慢动"),
  summary: t("The framing guardrail, why takes stop by themselves, and slow head movement.", "画面守护、录制为什么会自动停止，以及慢慢转头。"),
  minutes: 3,
  version: "1",
  steps: [
    {
      title: t("Keep your hands in the middle", "双手保持在画面中间"),
      visual: { id: "guardrail" },
      body: [
        t(
          "While you record, the green box stays on screen. When a hand starts to leave, it pulses amber and arrows point back toward the centre.",
          "录制时绿色框一直显示。手快要离开时，框会闪黄色，箭头指回中间。",
        ),
      ],
      screen: [{ where: t("Glasses", "眼镜"), text: t("Bring both hands toward the centre", "把双手移回中间") }],
      tip: t("Work in front of you at a comfortable distance, not so close the camera can't focus.", "在身体前方舒适的距离工作，不要太近以免摄像头无法对焦。"),
    },
    {
      title: t("When a hand leaves, the take stops", "手离开画面，录制就会停止"),
      warn: t(
        "If a hand stays out of the frame for about a second, or both hands disappear, the take stops by itself and is thrown away.",
        "如果一只手离开画面约一秒，或双手都不见了，录制会自动停止，这一段会被丢弃。",
      ),
      screen: [
        { where: t("Glasses", "眼镜"), text: t("A hand left the frame", "一只手离开了画面") },
        { where: t("Glasses", "眼镜"), text: t("Recording stopped. Bring both hands back into the centre, then press the pedal to restart the take.", "录制已停止。把双手移回中间，然后踩踏板重新开始。") },
      ],
      body: [t("Bring your hands back and press the pedal to start a new take.", "把手移回来，踩踏板开始新的一段。")],
    },
    {
      title: t("Move your head slowly", "头部慢慢转动"),
      visual: { id: "head-motion" },
      body: [
        t(
          "Quick head turns blur the video and get takes rejected. Turn your head slowly and smoothly; to look somewhere else, turn your whole body slowly.",
          "快速转头会让画面模糊，导致被拒收。头部要慢慢、平稳地转动；要看别的地方时，慢慢转动整个身体。",
        ),
      ],
      doList: [t("Keep the work in the centre of the view.", "让工作内容保持在画面中央。"), t("Slow, smooth turns.", "慢慢地、平稳地转动。")],
      dontList: [t("Quick glances over your shoulder.", "快速回头扫一眼。"), t("Looking at your phone mid-take.", "录制中看手机。")],
    },
  ],
  quiz: [
    {
      q: t("A hand leaves the frame for a few seconds. What happens?", "一只手离开画面几秒钟，会怎样？"),
      options: [t("Nothing", "没什么影响"), t("The take stops by itself and is thrown away; start a new one", "录制自动停止并丢弃，需要重新开始"), t("The station switches off", "工作站关机")],
      answer: 1,
      why: t("The guardrail stops takes without hands, because the client can't use them.", "画面守护会停止没有双手的录制，因为客户用不了这样的视频。"),
    },
    {
      q: t("You need to look at a shelf behind you.", "你需要看身后的架子。"),
      options: [t("Glance quickly over your shoulder", "快速回头看一眼"), t("Turn your whole body slowly", "慢慢转动整个身体"), t("Cancel the take", "取消这一段")],
      answer: 1,
      why: t("Fast head turns blur the video.", "快速转头会让画面模糊。"),
    },
    {
      q: t("Where should your hands be most of the time?", "大部分时间双手应该在哪里？"),
      options: [t("In the middle of the view", "画面中间"), t("At the edges", "画面边缘"), t("Out of view, so the objects show", "画面外，好让物品露出来")],
      answer: 0,
      why: t("Hands at work in the middle are what the data is for.", "画面中间正在工作的双手正是这些数据的用途所在。"),
    },
  ],
};

const narration: Lesson = {
  id: "narration",
  title: t("Narration and audio", "解说与音频"),
  summary: t("When your voice is recorded, how to narrate, and what never to say.", "什么时候录你的声音、怎样解说，以及绝对不能说的内容。"),
  minutes: 4,
  version: "1",
  steps: [
    {
      title: t("Is audio on?", "音频开着吗？"),
      visual: { id: "audio-off" },
      body: [
        t(
          "Each project and station decides whether takes record your voice. The mic pill in the glasses tells you: “Recording audio”, “Mic ready” or “Audio off”.",
          "是否录你的声音由项目和工作站决定。眼镜里的麦克风标签会显示：“正在录音”、“麦克风就绪”或“音频已关闭”。",
        ),
        t(
          "When audio is off there is no mic check and narration is added after recording: you don't have to talk. Still never say a name.",
          "音频关闭时没有麦克风检查，解说会在录制后补充：你不需要说话。但仍然不能说出任何姓名。",
        ),
      ],
      screen: [{ where: t("Settings", "设置"), text: t("Off: no mic, no mic check. Narration is added after capture.", "关闭：不录麦克风，不做麦克风检查。解说在录制后补充。") }],
      tip: t("Your project's lesson says which applies to you.", "你的项目课程会说明适用哪一种。"),
    },
    {
      title: t("Audio on: act first, then say it", "开启音频时：先做，再说"),
      visual: { id: "narration" },
      body: [
        t(
          "Finish an action, then say what you did, in one full sentence. Keep talking while your hands work: at least one full sentence every 8–10 seconds.",
          "完成一个动作后，用一句完整的话说出你刚才做了什么。双手在干活时嘴不要停：至少每 8 到 10 秒说一句完整的话。",
        ),
      ],
      doList: [t("“我把电源线拔了下来。” I unplugged the power cable.", "“我把电源线拔了下来。”")],
      dontList: [t("“我现在要拔电源线。” Now I'm going to unplug the cable. (Announcing the next step is rejected.)", "“我现在要拔电源线。”（提前预告下一步会被拒收。）")],
    },
    {
      title: t("Say what is there", "说出看到的东西"),
      bullets: [
        t("Name every tool and object: “the red power cable”, not “this” or “it”.", "说出每件工具和物品的名称：“红色的电源线”，不要说“这个”或“它”。"),
        t("Describe the scene at the start, when you move, and while you wait.", "开始时、移动时、等待时，描述周围的环境。"),
        t("Say what changed after each step; say mistakes and how you fixed them.", "每一步完成后说出发生了什么变化；出错时说出错误和纠正方法。"),
        t("The take summary warns if you were silent too long (over 30 s) or too sparse.", "录制总结会提示沉默太久（超过 30 秒）或说得太少。"),
      ],
      screen: [{ where: t("Take summary", "录制总结"), text: t("Silent for over 30 s — keep talking while you work", "沉默超过 30 秒——干活时请持续说话") }],
    },
    {
      title: t("Never", "绝对禁止"),
      warn: t(
        "Never say a name (your own included), an address, a phone number, an ID or a license plate. Never read papers or screens aloud. Don't talk with other people during a take: one voice per clip.",
        "不要说出任何姓名（包括你自己的）、地址、电话号码、证件号或车牌号。不要朗读纸张或屏幕上的内容。录制中不要和别人交谈：每段只能有一个人的声音。",
      ),
      body: [t("Say “my coworker” or “the customer” instead of a name.", "提到别人时说“我的同事”或“顾客”，不要说名字。")],
    },
  ],
  quiz: [
    {
      q: t("Which narration is right?", "哪一句解说是正确的？"),
      options: [t("“我现在要拔电源线。” (Now I'm going to unplug the cable.)", "“我现在要拔电源线。”"), t("“我把电源线拔了下来。” (I unplugged the power cable.)", "“我把电源线拔了下来。”"), t("Saying nothing", "什么都不说")],
      answer: 1,
      why: t("Act first, then say what you did.", "先做，再说你刚才做了什么。"),
    },
    {
      q: t("The mic pill says “Audio off”. What do you do?", "麦克风标签显示“音频已关闭”，你怎么做？"),
      options: [
        t("Narrate louder", "大声解说"),
        t("Record normally: narration is added later. Still never say names", "正常录制：解说之后补充。但仍然不能说姓名"),
        t("Stop work and wait", "停工等待"),
      ],
      answer: 1,
      why: t("With audio off nothing you say is recorded, but other rules still apply.", "音频关闭时你说的话不会被录下，但其他规则照样适用。"),
    },
    {
      q: t("A coworker asks you something mid-take.", "录制中同事问你事情。"),
      options: [t("Answer them, it's fine", "回答他，没关系"), t("Don't talk during a take; stop the take first if you must", "录制中不要交谈；必须说话时先停止录制"), t("Cancel & discard", "取消并丢弃")],
      answer: 1,
      why: t("Only one voice per clip, and a name said by anyone rejects the clip.", "每段只能有一个人的声音，任何人说出名字都会导致整段被拒收。"),
    },
  ],
};

const stopProcessing: Lesson = {
  id: "stop-not-cancel",
  title: t("Stop, never Cancel · keep it on", "按停止，不要取消 · 保持开机"),
  summary: t("How to end a take, what “Still processing” means, and never cutting the power.", "怎样结束一段录制、“仍在处理”是什么意思，以及绝不断电。"),
  minutes: 4,
  version: "1",
  steps: [
    {
      title: t("Always Stop", "永远按停止"),
      visual: { id: "stop-cancel" },
      body: [
        t(
          "To end a take press the pedal (or ■ Stop, or hold the gesture). The take is saved: “Saving recording”, then the take report.",
          "结束录制时踩踏板（或按 ■ 停止，或保持手势）。这一段会被保存：先显示“正在保存录制”，然后是录制报告。",
        ),
      ],
      warn: t(
        "“Cancel & discard” throws the take away, without asking. Never use it on a take you worked on, even one with a mistake: Stop it and tell your Lead, who removes bad takes.",
        "“取消并丢弃”会直接丢掉这一段，不会再确认。录过的内容绝不要用它，即使有错误：按停止，然后告诉主管，由主管删除不合格的录制。",
      ),
      screen: [{ where: t("Never press", "不要按"), text: t("Cancel & discard", "取消并丢弃") }],
    },
    {
      title: t("After Stop: still processing", "停止之后：仍在处理"),
      visual: { id: "processing" },
      body: [
        t(
          "After a take, the operator device still encodes the video for a while. The main menu and the back screen say so:",
          "一段录制结束后，操作设备还要继续编码一段时间。主菜单和背屏会显示：",
        ),
      ],
      screen: [
        { where: t("Glasses, main menu", "眼镜主菜单"), text: t("Still processing the last take — keep the station switched on", "仍在处理上一段录制——请保持设备开机") },
        { where: t("Back screen", "背屏"), text: t("PROCESSING · Converting last take", "PROCESSING · 正在转换上一段") },
      ],
      tip: t("You can keep working while it processes. Just don't switch the station off.", "处理期间可以继续工作，只是不要关机。"),
    },
    {
      title: t("Never cut the power mid-take or while processing", "录制中或处理中绝不断电"),
      warn: t(
        "Pulling the battery while a take is recording or processing strands it: it may never finish or upload.",
        "在录制或处理时拔掉电池，这一段会卡住：可能再也无法完成或上传。",
      ),
      bullets: [
        t("Only power off when the station is idle: not recording, and no “Still processing” notice.", "只在工作站空闲时关机：没有在录制，也没有“仍在处理”提示。"),
        t("There is no shutdown button: disconnect the battery, and only then.", "没有关机按钮：只在这时断开电池。"),
        t("Swap the battery before it runs flat, between takes and when nothing is processing. A flat battery stops a take mid-recording.", "电池没电前要更换，在两段之间且没有处理任务时更换。电池耗尽会让正在录制的一段中断。"),
      ],
    },
    {
      title: t("Don't delete takes", "不要删除录制"),
      dontList: [t("Don't use × (Delete episode) in the recordings list: it deletes at once, without asking.", "不要使用录制列表里的 ×（删除）：它会直接删除，不会确认。")],
      body: [t("If a take broke a rule, tell your Lead the task and the time. They remove it before delivery.", "如果某段录制违反了规则，告诉主管任务名称和时间，由主管在交付前删除。")],
    },
  ],
  quiz: [
    {
      q: t("You made a mistake halfway through a take. What do you press?", "录到一半出了错，按什么？"),
      options: [t("Cancel & discard", "取消并丢弃"), t("Stop (the pedal), then tell your Lead if the take should be removed", "停止（踩踏板），如果需要删除再告诉主管"), t("Pull the battery", "拔掉电池")],
      answer: 1,
      why: t("Stop keeps the take; the Lead decides what is removed. Cancel loses it for good.", "停止会保留这一段，由主管决定是否删除。取消就永远丢失了。"),
    },
    {
      q: t("The menu says “Still processing the last take — keep the station switched on”. Can you switch the station off?", "菜单显示“仍在处理上一段录制——请保持设备开机”，可以关机吗？"),
      options: [t("Yes, the take is saved", "可以，已经保存了"), t("No, wait until the notice is gone", "不可以，等提示消失"), t("Yes, if the battery is low", "电量低时可以")],
      answer: 1,
      why: t("The take is still being encoded on the operator device; switching off strands it.", "操作设备还在编码这一段，关机会让它卡住。"),
    },
    {
      q: t("The battery is nearly empty and you're about to start a 10-minute take.", "电池快没电了，你正准备录一段 10 分钟的视频。"),
      options: [t("Start, it will probably last", "开始录，应该够用"), t("Swap the battery first, while nothing is recording or processing", "先在没有录制和处理时换电池"), t("Record a shorter take under TEST", "在 TEST 下录短一点")],
      answer: 1,
      why: t("A flat battery stops the take mid-recording.", "电池耗尽会让录制中途停止。"),
    },
  ],
};

const feedback: Lesson = {
  id: "feedback",
  title: t("Feedback from your Lead", "主管反馈"),
  summary: t("Notes on the station screens, and why you must acknowledge them.", "工作站屏幕上的反馈，以及为什么必须确认。"),
  minutes: 3,
  version: "1",
  steps: [
    {
      title: t("Notes appear between takes", "反馈在两段之间弹出"),
      visual: { id: "feedback" },
      body: [
        t(
          "Leads watch a short preview of every take on the dashboard. They can send a note, with a marked-up picture and the time in the take, to you (“For you”) or to the station (“For everyone”).",
          "主管会在后台查看每一段的简短预览，并可以发送反馈，附带标注过的图片和在录制中的时间点，发给你（“给你”）或整个工作站（“给所有人”）。",
        ),
        t("It pops up on the glasses and the back screen between takes, never during one.", "反馈会在两段之间弹出在眼镜和背屏上，录制中不会弹出。"),
      ],
    },
    {
      title: t("Read it, then tap “Got it”", "看完后点“知道了”"),
      body: [
        t(
          "Read the note and look at the picture: it shows exactly what to change. Then tap “Got it”. A required note blocks the next take until it is acknowledged.",
          "阅读反馈并查看图片：图片会准确标出需要改进的地方。然后点“知道了”。必读反馈在确认之前会阻止下一段录制。",
        ),
      ],
      screen: [
        { where: t("Button", "按钮"), text: t("Got it", "知道了") },
        { where: t("Required note", "必读反馈"), text: t("Tap “Got it” to start the next take.", "点“知道了”后才能开始下一段录制。") },
      ],
      bullets: [
        t("Tapping it on either screen clears it on both.", "在任意一块屏幕上点了，两块屏幕都会清除。"),
        t("“Got it” tells your Lead you read it and will apply it; they see who acknowledged and when.", "“知道了”表示你已阅读并会照做；主管能看到谁在什么时候确认了。"),
        t("If a note is unclear, ask your Lead before the next take.", "如果反馈不清楚，在下一段之前问主管。"),
      ],
    },
  ],
  quiz: [
    {
      q: t("A note pops up and the station won't start the next take. Why?", "弹出一条反馈，工作站无法开始下一段，为什么？"),
      options: [t("The battery is low", "电量低"), t("It's a required note: read it and tap “Got it”", "这是必读反馈：看完后点“知道了”"), t("The camera is broken", "摄像头坏了")],
      answer: 1,
      why: t("Required notes must be acknowledged before the next take.", "必读反馈必须在下一段之前确认。"),
    },
    {
      q: t("What does tapping “Got it” tell your Lead?", "点“知道了”会告诉主管什么？"),
      options: [t("Nothing", "什么也不会"), t("That you read the note and will apply it", "你已阅读并会照做"), t("That you disagree", "你不同意")],
      answer: 1,
      why: t("Leads see each acknowledgement with its time.", "主管能看到每次确认及其时间。"),
    },
    {
      q: t("Where do the notes show?", "反馈显示在哪里？"),
      options: [t("Only on egodash", "只在 egodash 上"), t("On the glasses and the back screen, between takes", "在两段之间，显示在眼镜和背屏上"), t("Only when you log in", "只在登录时")],
      answer: 1,
      why: t("They show on both station screens between takes.", "它们在两段之间显示在工作站的两块屏幕上。"),
    },
  ],
};

const uploads: Lesson = {
  id: "uploads",
  title: t("Uploads, Wi-Fi and the end of the day", "上传、Wi-Fi 与下班"),
  summary: t("Takes upload by themselves; what to check, and how to finish the day.", "录制会自动上传；要检查什么，以及怎样结束一天的工作。"),
  minutes: 3,
  version: "1",
  steps: [
    {
      title: t("Uploads run by themselves", "上传会自动进行"),
      visual: { id: "data-path" },
      body: [
        t(
          "When a take stops, the station queues it and uploads it in the background, also while you record the next one. Nobody needs to start or wait for uploads.",
          "一段录制停止后，工作站会把它排进队列并在后台上传，录制下一段时也一样。不需要手动上传，也不需要等。",
        ),
        t("Until it is uploaded, the take exists only on the station.", "上传完成之前，这一段只保存在工作站上。"),
      ],
      screen: [
        { where: t("Back screen, Upload", "背屏 · 上传"), text: t("QUEUED · 3 waiting", "QUEUED · 3 个等待中") },
        { where: t("Back screen, Upload", "背屏 · 上传"), text: t("SYNCED · nothing pending", "SYNCED · 无待上传") },
      ],
    },
    {
      title: t("Wi-Fi", "Wi-Fi"),
      visual: { id: "upload" },
      bullets: [
        t("The Wi-Fi panel in the glasses rates the upload speed: Good at 20 Mbps or more, Slow at 5 or more (takes queue up), below that too slow to keep up.", "眼镜里的 Wi-Fi 面板会评估上传速度：20 Mbps 以上为良好，5 以上为较慢（会排队），更低则跟不上。"),
        t("The station can show offline on the dashboard and still record normally; takes upload later.", "后台显示工作站离线时，它仍可以正常录制，之后再上传。"),
        t("If it stays slow, move closer to the access point and tell your Lead.", "如果一直很慢，靠近路由器并告诉主管。"),
      ],
      dontList: [t("Don't change the station's Wi-Fi or plug the venue's cable into it.", "不要更改工作站的 Wi-Fi，也不要把场地网线插上去。")],
    },
    {
      title: t("End of the day", "下班时"),
      bullets: [
        t("Stop the last take and wait for its report. End your shift.", "停止最后一段，等报告出来，然后结束当班。"),
        t("Leave the station on and on Wi-Fi until the upload queue is empty (SYNCED).", "保持工作站开机并连着 Wi-Fi，直到上传队列清空（SYNCED）。"),
        t("Only then disconnect the battery, and charge it for the next day.", "然后再断开电池，并给电池充电备用。"),
      ],
      tip: t(
        "If it must be switched off sooner while idle, nothing is lost: uploads resume next time it is on Wi-Fi. Tell your Lead.",
        "如果必须在空闲时提前关机，数据不会丢失：下次连上 Wi-Fi 会继续上传。告诉主管即可。",
      ),
    },
  ],
  quiz: [
    {
      q: t("Do you need to start an upload after each take?", "每段录制后需要手动上传吗？"),
      options: [t("Yes, from the menu", "需要，在菜单里上传"), t("No, it uploads by itself in the background", "不需要，会在后台自动上传"), t("Only at the end of the day", "只在下班时")],
      answer: 1,
      why: t("Uploads are automatic, also while you record.", "上传是自动的，录制时也在进行。"),
    },
    {
      q: t("End of the day: the back screen shows “Upload: QUEUED · 5 waiting”.", "下班时背屏显示“上传：QUEUED · 5 个等待中”。"),
      options: [t("Switch it off", "关机"), t("Leave it on and on Wi-Fi until it shows SYNCED", "保持开机并连着 Wi-Fi，直到显示 SYNCED"), t("Delete the takes", "删除这些录制")],
      answer: 1,
      why: t("The five takes exist only on the station until they upload.", "这 5 段在上传之前只保存在工作站上。"),
    },
    {
      q: t("The dashboard shows the station offline, but it records normally.", "后台显示工作站离线，但录制正常。"),
      options: [t("The takes are lost", "录制丢失了"), t("Takes are safe on the station and upload later; check the Wi-Fi", "录制安全地保存在工作站上，之后会上传；检查 Wi-Fi"), t("Stop recording for the day", "今天停止录制")],
      answer: 1,
      why: t("Offline means no network, not lost data.", "离线只是没有网络，数据并没有丢。"),
    },
  ],
};

const goodTakes: Lesson = {
  id: "good-takes",
  title: t("Good takes and getting help", "合格的录制与求助"),
  summary: t("The shape of a usable take, privacy, OK vs DEGRADED, and who to tell.", "可用录制的结构、隐私、OK 与 DEGRADED，以及该告诉谁。"),
  minutes: 4,
  version: "1",
  steps: [
    {
      title: t("The shape of a good take", "合格录制的结构"),
      visual: { id: "take-shape" },
      body: [
        t(
          "Show the starting state, do the whole task from beginning to end, show the finished result for a few seconds, then stop.",
          "先展示开始状态，从头到尾完整做完任务，把完成结果展示几秒钟，然后停止。",
        ),
        t(
          "Keep idle time short. If you must stop for longer, end the take and start a new one later. Don't repeat the same thing to fill time.",
          "空闲时间要短。需要停下来较长时间时，结束这一段，之后再开始新的一段。不要为了凑时间重复录同样的内容。",
        ),
      ],
      tip: t("Your project's lesson gives the allowed take length.", "你的项目课程会给出允许的录制时长。"),
    },
    {
      title: t("Privacy", "隐私"),
      visual: { id: "privacy" },
      body: [
        t(
          "No other people, no names, no readable papers or screens, no license plates. Before you start, put away or turn over papers, labels with names, ID cards and phones.",
          "不能出现其他人、姓名、能看清的纸张或屏幕、车牌。开始前，把纸张、带姓名的标签、证件和手机收起来或翻过去。",
        ),
      ],
      warn: t("One slip rejects the whole clip.", "出现一次，整段视频就会被拒收。"),
    },
    {
      title: t("OK or DEGRADED", "OK 还是 DEGRADED"),
      visual: { id: "take-report" },
      body: [
        t(
          "After each take the report shows frames, average fps, dropped frames and the longest gap. A take that lost no frames is OK; one that did is “DEGRADED – N frames lost”.",
          "每段结束后，报告会显示帧数、平均帧率、丢帧和最长间隔。没有丢帧的是 OK；丢了帧的是“DEGRADED – 丢失 N 帧”。",
        ),
        t(
          "Lost frames are usually the station, not you. Tell your Lead with the take time, and keep recording unless it repeats.",
          "丢帧通常是工作站的问题，不是你的问题。把录制时间告诉主管，除非反复出现，否则继续录制。",
        ),
      ],
      screen: [{ where: t("During a take", "录制中"), text: t("⚠ Frame gap exceeded 40ms — Consider stopping.", "⚠ 帧间隔超过 40ms——建议停止。") }],
      tip: t(
        "On egodash, My performance shows which of your takes were accepted and why not: wrong length, too dark, head moved too fast, hands out of view, no narration.",
        "在 egodash 的“我的表现”里可以看到哪些录制被接受，以及没被接受的原因：时长不对、太暗、头转太快、双手不在画面内、没有解说。",
      ),
    },
    {
      title: t("Who to tell", "该告诉谁"),
      visual: { id: "report-chain" },
      body: [
        t("Tell your Lead (site supervisor) straight away. They report to the remote technician the same day.", "立即告诉主管（现场负责人）。主管会在当天报告给远程技术员。"),
      ],
      bullets: [
        t("Station number, date and time.", "工作站编号、日期和时间。"),
        t("What happened and what the screens showed (a photo of the screens helps).", "发生了什么、屏幕上显示了什么（拍下屏幕更好）。"),
        t("What you tried.", "你尝试过什么。"),
        t("Any take that should be removed (task and time): someone walked in, a name was said, a paper or screen was readable, the wrong task was selected.", "需要删除的录制（任务和时间）：有人走进画面、说出了姓名、纸张或屏幕能看清、选错了任务。"),
      ],
    },
  ],
  quiz: [
    {
      q: t("The take report says “DEGRADED – 12 frames lost”.", "录制报告显示“DEGRADED – 丢失 12 帧”。"),
      options: [
        t("Delete the take", "删除这一段"),
        t("Tell your Lead with the take time; keep recording unless it repeats", "把录制时间告诉主管；除非反复出现，否则继续录"),
        t("Pull the battery", "拔掉电池"),
      ],
      answer: 1,
      why: t("Lost frames are usually the station; the Lead tracks it.", "丢帧通常是工作站的问题，由主管跟进。"),
    },
    {
      q: t("Someone walked into the shot mid-take. What do you do?", "录制中有人走进了画面，你怎么做？"),
      options: [
        t("Keep going, nobody will notice", "继续录，没人会注意"),
        t("Stop the take and tell your Lead the task and time so it can be removed", "停止录制，把任务和时间告诉主管以便删除"),
        t("Cancel & discard", "取消并丢弃"),
      ],
      answer: 1,
      why: t("Always Stop; the Lead removes the take before delivery.", "永远按停止；由主管在交付前删除。"),
    },
    {
      q: t("Which take is shaped right?", "哪种录制结构是对的？"),
      options: [
        t("Start mid-task, stop when tired", "从任务中途开始，累了就停"),
        t("Show the start, do the whole task, show the result, then stop", "展示开始状态，完整做完任务，展示结果，然后停止"),
        t("Record the same steps twice to fill time", "把同样的步骤录两遍凑时间"),
      ],
      answer: 1,
      why: t("Clients need whole tasks with a visible start and end.", "客户需要完整的任务，开始和结束都要能看到。"),
    },
  ],
};

export const BASICS: Course = {
  id: "basics",
  kind: "basics",
  title: t("Recording basics", "录制基础"),
  summary: t(
    "For everyone who records: the station, logging in, calibration, recording, stopping safely, feedback and uploads.",
    "所有录制人员必修：工作站、登录、校准、录制、安全停止、反馈和上传。",
  ),
  lessons: [yourStation, startShift, calibration, chooseTask, recordTake, handsMotion, narration, stopProcessing, feedback, uploads, goodTakes],
};
