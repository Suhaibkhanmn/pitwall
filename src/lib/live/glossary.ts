import { isRegulation2026, regulationAnswer2026 } from "@/lib/live/regulations-2026";

type GlossaryContext = {
  currentRaceUse?: string | null;
  seasonYear?: number | null;
};

type GlossaryEntry = {
  patterns: RegExp[];
  answer: (context: GlossaryContext) => string;
};

function withContext(base: string, context: GlossaryContext) {
  return context.currentRaceUse ? `${base} In this race: ${context.currentRaceUse}` : base;
}

const entries: GlossaryEntry[] = [
  {
    patterns: [/braking\s*zone/, /\bbrake\s*zone\b/],
    answer: (context) =>
      withContext(
        "The braking zone is the short stretch before a corner where the driver slows the car and picks the line into the turn. The important bit is tyre load: braking throws force onto the front tyres, so the car ahead can cover the inside while the car behind tries braking a little later without locking up or running wide.",
        context,
      ),
  },
  {
    patterns: [/braking\s*point|brake\s*point/],
    answer: (context) =>
      withContext(
        "The braking point is the spot where the driver first hits the brakes. Braking later can help an overtake, but the car still has to slow, turn, and keep the tyres gripping. Miss it by a little and the driver runs wide or overheats the fronts.",
        context,
      ),
  },
  {
    patterns: [/\bapex\b/],
    answer: (context) =>
      withContext(
        "The apex is the inside point of a corner the driver aims for. Hit it cleanly and the car can rotate early, get on throttle sooner, and carry speed onto the next straight. Miss it and the car behind can get a better exit.",
        context,
      ),
  },
  {
    patterns: [/turn[\s-]?in/],
    answer: (context) =>
      withContext(
        "Turn-in is the moment the driver starts steering into the corner. If the car is unstable there, the driver has to slow earlier or take a wider line.",
        context,
      ),
  },
  {
    patterns: [/understeer|understeering/],
    answer: (context) =>
      withContext(
        "Understeer means the front of the car will not turn enough, so the driver runs wide. Usually the front tyres or front aero are not giving enough grip. Following another car can make it worse because the front wing gets weaker air.",
        context,
      ),
  },
  {
    patterns: [/oversteer|oversteering/],
    answer: (context) =>
      withContext(
        "Oversteer means the rear of the car steps out. A little bit helps the car rotate, but too much makes the driver catch the slide instead of accelerating. That costs exit speed and can turn into a spin.",
        context,
      ),
  },
  {
    patterns: [/car\s*balance|\bbalance\b/],
    answer: (context) =>
      withContext(
        "Car balance is how the grip is shared between front and rear. A balanced car lets the driver brake, turn, and apply throttle without fighting understeer or oversteer.",
        context,
      ),
  },
  {
    patterns: [/traction\s*zone/, /corner\s*exit/],
    answer: (context) =>
      withContext(
        "The traction zone is where the driver gets back on throttle after the corner. This is where rear grip matters most: a clean exit gives speed all the way down the next straight, while wheelspin wastes time and heats the rear tyres.",
        context,
      ),
  },
  {
    patterns: [
      /(tow|slipstream).*dirty\s*air/,
      /dirty\s*air.*(tow|slipstream)/,
    ],
    answer: (context) =>
      withContext(
        "The tow helps on the straight because the car ahead punches a hole in the air. Dirty air hurts in the corners because the same messy airflow gives the following car less front grip. So the driver wants to be close on the straight, but not stuck behind for too many corners.",
        context,
      ),
  },
  {
    patterns: [/dirty\s*air/],
    answer: (context) =>
      withContext(
        "Dirty air is the messy airflow coming off the car ahead. The car behind loses some front grip, so it slides more in corners. That is why a driver can be fast on the straight but still struggle to stay close through the corner.",
        context,
      ),
  },
  {
    patterns: [
      /\b(follow|following|behind|traffic)\b.*\b(tyres?|tires?|hurt|overheat|heat|wear|degrad|slide|sliding)\b/,
      /\b(tyres?|tires?|overheat|heat|wear|degrad|slide|sliding)\b.*\b(follow|following|behind|traffic|another\s+car)\b/,
    ],
    answer: (context) =>
      withContext(
        "When a driver follows closely, the car ahead leaves messy air behind it. The front of the following car loses grip, so it slides more through corners. Sliding heats the tyre surface; once it gets too hot, grip drops. That is why drivers sometimes back off for a lap, cool the tyres, and then attack again.",
        context,
      ),
  },
  {
    patterns: [/wake|turbulent\s*air/],
    answer: (context) =>
      withContext(
        "The wake is the messy air left behind a car. Following in it gives less predictable downforce, so the car behind may look quick on the straight but struggle through the corner.",
        context,
      ),
  },
  {
    patterns: [/clean\s*air|free\s*air|undisturbed\s*air/],
    answer: (context) =>
      withContext(
        "Clean air means no car directly ahead disturbing the airflow. The wings and floor work more predictably, so the driver can brake and turn without reacting to another car's wake. It usually helps tyre temperature and lap time.",
        context,
      ),
  },
  {
    patterns: [/\bdrs\b/],
    answer: (context) =>
      withContext(
        isRegulation2026(context.seasonYear)
          ? "In older F1, DRS was the rear-wing flap that helped a car pass on the straight. Here, think of the same problem with different tools: tow, aero mode, and battery use decide whether the car behind has enough straight-line help to attack."
          : "DRS is the rear-wing flap overtaking aid: open the flap in a zone when close enough to the car ahead. It reduces drag on the straight, but the driver still needs a clean exit and enough battery to finish the move.",
        context,
      ),
  },
  {
    patterns: [/active\s*aero|active\s*aerodynamics|x\s*mode|z\s*mode/],
    answer: (context) =>
      withContext(
        "Active aero means the car can change wing configuration between higher grip and lower drag states. The simple read: more wing helps the car hold on through corners; less drag helps it run faster on the straight.",
        context,
      ),
  },
  {
    patterns: [/\bboost\b|overtake\s*mode|extra\s*energy|energy\s*boost/],
    answer: (context) =>
      withContext(
        "Boost is extra electrical deployment used to attack or defend. In race terms, spending it can help complete a pass, but a failed attack can leave the driver with less energy to fight on the next straight.",
        context,
      ),
  },
  {
    patterns: [/recharg|harvest|harvesting|energy\s*management/],
    answer: (context) =>
      withContext(
        "Recharge means the car is recovering electrical energy instead of spending it. The driver may look slower for a moment, but the team is trying to refill the battery for a stronger attack or defence later.",
        context,
      ),
  },
  {
    patterns: [/\bdelta\b|time\s*delta|pace\s*delta/],
    answer: (context) =>
      withContext(
        "Delta means a time difference. It can be the gap to another car, how much faster or slower a lap was, or the target time the team wants. Engineers use it to decide whether a driver is gaining enough to attack, losing enough to pit, or safe enough to manage tyres.",
        context,
      ),
  },
  {
    patterns: [/\binterval\b|gap\s*ahead|gap\s*behind|time\s*gap/],
    answer: (context) =>
      withContext(
        "Interval is the time gap between two cars on track. A small interval means the car behind can pressure and use the tow. A bigger interval lets the car ahead stop defending and drive smoother laps.",
        context,
      ),
  },
  {
    patterns: [/\bgap\b/],
    answer: (context) =>
      withContext(
        "Gap is the time between cars. Engineers care because a gap decides two things: can the car behind attack, and can a car pit without rejoining in traffic?",
        context,
      ),
  },
  {
    patterns: [/out[\s-]?lap/],
    answer: (context) =>
      withContext(
        "The out-lap is the first lap after a pit stop. Fresh tyres can be quicker, but only once they are warm and the car has space. A bad out-lap can kill an undercut.",
        context,
      ),
  },
  {
    patterns: [/in[\s-]?lap/],
    answer: (context) =>
      withContext(
        "The in-lap is the lap just before a driver pits. It is important because the stop clock really starts before the pit lane: a slow in-lap can lose the position before the mechanics even touch the car.",
        context,
      ),
  },
  {
    patterns: [/lift[\s-]?off|lifting\s*off|lift\s*early/],
    answer: (context) =>
      withContext(
        "Lift-off means coming off the throttle before braking or before the normal full-throttle point. Drivers do it to save energy, fuel, brakes, or tyre temperature, but it costs lap time.",
        context,
      ),
  },
  {
    patterns: [/lock[\s-]?up|locked\s*up|front\s*lock|rear\s*lock/],
    answer: (context) =>
      withContext(
        "A lock-up happens when a tyre stops rotating under braking and slides. It loses grip, can flat-spot the tyre, and often ruins the next corner exit.",
        context,
      ),
  },
  {
    patterns: [/tyre\s*warm[\s-]?up|tire\s*warm[\s-]?up|warm[\s-]?up|temperature\s*window/],
    answer: (context) =>
      withContext(
        "Tyre warm-up is getting the tyre into its working temperature range. Too cold and the car slides; too hot and the tyre overheats. A pit stop only pays off if the new tyre comes alive quickly.",
        context,
      ),
  },
  {
    patterns: [/tyre\s*surface|tire\s*surface|surface\s*temperature|carcass/],
    answer: (context) =>
      withContext(
        "The tyre surface is the rubber touching the track; it reacts quickly to sliding. The carcass is the tyre structure underneath; it changes more slowly. Teams care about both because grip can disappear if either temperature is wrong.",
        context,
      ),
  },
  {
    patterns: [/marbles/],
    answer: (context) =>
      withContext(
        "Marbles are loose bits of rubber that build up off the racing line. Driving through them reduces grip, so a driver who goes wide can lose momentum for the next straight.",
        context,
      ),
  },
  {
    patterns: [/brake\s*bias|braking\s*bias/],
    answer: (context) =>
      withContext(
        "Brake bias is how braking force is split between the front and rear wheels. More front bias can make the car stable but risk front lock-ups; more rear bias can help rotation but make the rear unstable.",
        context,
      ),
  },
  {
    patterns: [
      /\b(why|how come).*\b(sit|stay|staying|follow|following)\b.*\b(behind|tow|slipstream)\b/,
      /\b(tow|slipstream)\b.*\b(forever|too long|whole lap|whole race)\b/,
    ],
    answer: (context) =>
      withContext(
        "The tow is useful on the straight, but the corners are the problem. Sit behind too long and the front tyres slide because the airflow is messy. The driver also spends battery trying to stay close. So the best attack is usually: get close, use the tow, make the move quickly. If it does not happen, back off and cool the tyres before trying again.",
        context,
      ),
  },
  {
    patterns: [/slipstream|\btow\b/],
    answer: (context) =>
      withContext(
        "A tow, or slipstream, is the straight-line speed gain from following another car. It helps an overtake attempt, but following too long can hurt the tyres in the corners.",
        context,
      ),
  },
  {
    patterns: [
      /\b(why|how come).*\b(can'?t|cannot|cant|doesn'?t|doesnt|not)\b.*\b(overtak|pass|send|move)\b/,
      /\b(overtak|pass|send|move)\b.*\b(corner|corners|braking|brake|straight|tow|battery|gap)\b/,
      /\bonly\b.*\b(overtak|pass)\b.*\b(corner|corners)\b/,
    ],
    answer: (context) =>
      withContext(
        "A pass is not just the corner itself. The driver has to get close before braking, usually with tow and battery on the straight. Then they need enough grip to brake later or hold a tighter line. If they arrive half a second too far back, there is no real move to make; if they force it anyway, they can run wide or cook the tyres.",
        context,
      ),
  },
  {
    patterns: [
      /\b(straight|straights|straight\s*line|straight-line)\b.*\b(corner|corners|braking|brake|overtak|pass|passes|work\s*harder|attack)\b/,
      /\b(corner|corners|braking|brake|overtak|pass|passes|attack)\b.*\b(straight|straights|straight\s*line|straight-line)\b/,
      /\b(work\s*harder|harder)\b.*\b(straight|straight-line|straight\s*line)\b/,
    ],
    answer: (context) =>
      withContext(
        "A pass is usually built on the straight and finished at the braking zone. The car behind needs the tow, low drag, and battery to arrive close enough before the corner. The actual move often happens when they brake: that is where the driver chooses the inside or outside line. If they start the straight too far back, they spend more battery just to get close, and the chance is gone before braking.",
        context,
      ),
  },
  {
    patterns: [/race\s*pace/],
    answer: (context) =>
      withContext(
        "Race pace is how fast a car can run consistently over a stint, not just one lap. It includes tyre life, traffic, fuel/energy saving, and how hard the driver can push without overheating the car or tyres.",
        context,
      ),
  },
  {
    patterns: [
      /why.*push/,
      /push.*every\s*lap/,
      /push.*all\s*(the\s*)?time/,
      /not\s*pushing/,
      /why.*not.*pushing/,
      /why.*(not|aren't|arent|isn't|isnt|dont|don't).*fast/,
      /why.*(not|aren't|arent|isn't|isnt|dont|don't).*(speed|quick|faster)/,
      /(why|how come).*(slow|slower)/,
      /why.*(not|dont|don't).*(overtake|pass)/,
      /why.*(not|dont|don't).*(go|going).*(speed|fast|faster|quick)/,
      /why.*(saving|save).*(tyres|tires|battery|car)/,
      /(why|how come).*(backing\s*off|back\s*off|backs\s*off|lift|lifting).*(faster|quick|close|behind|attack)?/,
      /(backing\s*off|back\s*off|backs\s*off).*(tyres|tires|battery|brakes|cool|temperature|heat)/,
    ],
    answer: (context) =>
      withContext(
        "They are not always going full speed because the car has limits: tyres, brakes, battery, and cooling. If they push too much now, the tyres can slide, the brakes can heat up, and the battery can run low, so the car may be slower a lap later. Teams usually save the big push for a real pass, a defence, or a pit-window moment.",
        context,
      ),
  },
  {
    patterns: [/\bstint\b|stint\s*length|stint\s*life/],
    answer: (context) =>
      withContext(
        "A stint is one run on the same set of tyres. It starts when a driver leaves the pits and ends when they stop again. The engineering question is simple: are these tyres still fast enough, or is the car now losing more time by staying out?",
        context,
      ),
  },
  {
    patterns: [/deg\s*offset|degradation\s*offset|tyre\s*offset|tire\s*offset/],
    answer: (context) =>
      withContext(
        "A deg offset is the performance difference created by tyre age. If one car has much fresher tyres, it may be faster enough to attack even if it lost track position by stopping.",
        context,
      ),
  },
  {
    patterns: [/pit\s*window|stop\s*window|box\s*window/],
    answer: (context) =>
      withContext(
        "A pit window is the group of laps where stopping starts to make sense. The team checks pit loss, rejoin traffic, tyre wear, and whether fresh tyres will recover the time lost in the pit lane.",
        context,
      ),
  },
  {
    patterns: [/undercut/],
    answer: (context) =>
      withContext(
        "An undercut is pitting before a rival, then using fresh tyres to go faster while the rival stays out on older tyres. It only works if the car rejoins with enough space to use that grip.",
        context,
      ),
  },
  {
    patterns: [/overcut/],
    answer: (context) =>
      withContext(
        "An overcut is staying out longer than a rival and trying to gain time before pitting. It works when the old tyres are still alive, or when the rival pits into traffic and cannot use the fresh tyres.",
        context,
      ),
  },
  {
    patterns: [/rejoin/],
    answer: (context) =>
      withContext(
        "Rejoin is where a driver comes back into the order after a pit stop. This is often the whole strategy: fresh tyres are useful only if the driver comes out with room to use them.",
        context,
      ),
  },
  {
    patterns: [/track\s*position/],
    answer: (context) =>
      withContext(
        "Track position is the value of being physically ahead on the road. Teams sometimes keep older tyres because being ahead can be worth more than having fresh tyres in traffic.",
        context,
      ),
  },
  {
    patterns: [/degradation|\bdeg\b|tyre\s*life|tire\s*life/],
    answer: (context) =>
      withContext(
        "Tyre degradation is lap time lost as the tyre wears, overheats, or starts sliding. Teams watch it because a tyre can look okay for one lap and then suddenly cost several tenths every lap.",
        context,
      ),
  },
  {
    patterns: [/graining/],
    answer: (context) =>
      withContext(
        "Graining happens when the tyre surface tears into small rough strips. It reduces grip for a while and often comes from sliding on a tyre that is not in the right temperature window.",
        context,
      ),
  },
  {
    patterns: [/blistering/],
    answer: (context) =>
      withContext(
        "Blistering is heat damage inside the tyre that breaks the surface. It usually means the tyre has been worked too hard and can lose performance quickly.",
        context,
      ),
  },
  {
    patterns: [/\bers\b|battery|deployment/],
    answer: (context) =>
      withContext(
        "ERS is the hybrid battery system. Drivers spend battery to attack or defend, then need time to recharge it. With these cars, battery use is a big reason a driver can look strong on one straight and weaker on the next.",
        context,
      ),
  },
  {
    patterns: [/no\s*further\s*action/],
    answer: (context) =>
      withContext(
        "No further action means race control or the stewards reviewed the incident and did not apply a penalty. It does not mean nothing happened; it means the official result is not changed by that incident.",
        context,
      ),
  },
  {
    patterns: [/investigation|investigated|noted/],
    answer: (context) =>
      withContext(
        "An investigation means officials are checking an incident before deciding whether to penalize anyone. Until the decision arrives, the teams still have to race normally but keep penalty risk in mind.",
        context,
      ),
  },
  {
    patterns: [/black\s*and\s*white|warning/],
    answer: (context) =>
      withContext(
        "A warning tells the driver they are close to crossing the line on driving standards or track limits. It is not the same as a time penalty, but it can change how aggressively they defend or attack.",
        context,
      ),
  },
  {
    patterns: [/time\s*penalty|penalty/],
    answer: (context) =>
      withContext(
        "A time penalty adds time to a driver's race or must be served at a stop. Strategy changes because the driver may need to build a gap, overtake quickly, or protect enough margin before the flag.",
        context,
      ),
  },
  {
    patterns: [/lift\s*and\s*coast/],
    answer: (context) =>
      withContext(
        "Lift and coast means lifting off the throttle before braking. It saves fuel, brakes, and temperatures. The cost is lap time, so teams use it when protecting the car matters more than chasing every tenth.",
        context,
      ),
  },
  {
    patterns: [/safety\s*car|\bsc\b|virtual\s*safety\s*car|\bvsc\b/],
    answer: (context) =>
      withContext(
        "A Safety Car slows the whole field and bunches the cars together. The engineering point is pit loss: because everyone is driving slowly, a pit stop costs less race time than it would at full speed. A VSC is similar, but the cars hold a controlled delta instead of bunching fully.",
        context,
      ),
  },
  {
    patterns: [/cooling|overheat|overheating|temperatures?/],
    answer: (context) =>
      withContext(
        "Cooling is about keeping tyres, brakes, engine, and battery in their working range. A driver can be close enough to attack but still back off if the car is overheating, because one failed move can make the next few laps slower.",
        context,
      ),
  },
];

export function answerGlossaryQuestion(questionText: string, context: GlossaryContext = {}) {
  const question = questionText.toLowerCase();
  const regulationAnswer = isRegulation2026(context.seasonYear) ? regulationAnswer2026(questionText) : null;
  if (regulationAnswer) return withContext(regulationAnswer, context);
  const match = entries.find((entry) => entry.patterns.some((pattern) => pattern.test(question)));
  return match?.answer(context) ?? null;
}
