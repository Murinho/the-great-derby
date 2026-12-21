import { AuthSurface } from "./lib/auth.js";
import { PredictionsSpace } from "./predictions.js";
import { ParticipantMasthead } from "./participant-masthead.js";
import "@fontsource/playfair-display/latin-700.css";
import "./participant-design.css";
export default function Participant() {
  return (
    <div className="participant-experience">
      <AuthSurface
        mode="player"
        masthead={(session) => <ParticipantMasthead session={session} />}
      >
        <PredictionsSpace />
      </AuthSurface>
    </div>
  );
}
