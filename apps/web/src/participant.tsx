import { AuthSurface } from "./lib/auth.js";
import { Tournament } from "./tournament.js";
export default function Participant() {
  return (
    <AuthSurface mode="player">
      <Tournament />
    </AuthSurface>
  );
}
