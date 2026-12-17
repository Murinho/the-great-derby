import { AuthSurface } from "./lib/auth.js";
import { PredictionsSpace } from "./predictions.js";
export default function Participant() {
  return (
    <AuthSurface mode="player">
      <PredictionsSpace />
    </AuthSurface>
  );
}
