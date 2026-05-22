export function isRegulation2026(year: number | null | undefined) {
  return typeof year === "number" && year >= 2026;
}

export function oneSecondAttackLabel(year: number | null | undefined) {
  return isRegulation2026(year) ? "tow and energy range" : "DRS or attack range";
}

export function closeFollowingHelpLabel(year: number | null | undefined) {
  return isRegulation2026(year) ? "tow, active aero, and energy deployment" : "DRS, tow, and battery deployment";
}

export function regulationAnswer2026(question: string) {
  const normalized = question.toLowerCase();

  if (/\bdrs\b/.test(normalized)) {
    return "In older F1, DRS was the rear-wing flap that helped a car pass on the straight. Here, think of the same problem with different tools: tow, aero mode, and battery use decide whether the car behind has enough straight-line help to attack.";
  }

  if (/active\s*aero|active\s*aerodynamics|x\s*mode|z\s*mode/.test(normalized)) {
    return "Active aero lets the car switch between more corner grip and less drag on the straight. Simple version: one mode helps the car stay planted; the other helps it run faster when attacking or defending.";
  }

  if (/\b(boost|energy|deployment|recharge|harvest|battery|ers)\b/.test(normalized)) {
    return "Battery use is a bigger part of the race now. Spending energy can help a pass or defence; recharging can make the car look weaker for a moment so it has power ready for the next fight.";
  }

  if (/regulation|rules|2026/.test(normalized)) {
    return "The useful race read is different from old DRS-era habits: watch aero mode, battery use, recharge, tow, tyre surface temperature, and how those choices shape attack or defence.";
  }

  return null;
}
