import { AuthSurface } from "./lib/auth.js";
import { PredictionsSpace } from "./predictions.js";
import { ParticipantMasthead } from "./participant-masthead.js";
import "./participant-design.css";
export default function Participant() {
  return (
    <AuthSurface
      mode="player"
      masthead={(session) => <ParticipantMasthead session={session} />}
    >
      <PredictionsSpace />
    </AuthSurface>
  );
}
