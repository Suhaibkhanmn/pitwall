import { liveJson } from "@/lib/api";
import { getLiveSetupState } from "@/lib/f1dash/setup";

export async function GET() {
  return liveJson(getLiveSetupState());
}
