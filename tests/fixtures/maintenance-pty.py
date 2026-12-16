"""Exercise operator entry points with fictional data; never print captured credentials."""
import errno
import os
import pty
import select
import subprocess
import time


def terminal(command, answers=()):
    master, slave = pty.openpty()
    process = subprocess.Popen(command, stdin=slave, stdout=slave, stderr=slave)
    os.close(slave)
    output = b""
    answered = 0
    deadline = time.monotonic() + 15
    try:
        while time.monotonic() < deadline:
            if select.select([master], [], [], 0.1)[0]:
                try:
                    data = os.read(master, 4096)
                except OSError as error:
                    if error.errno == errno.EIO:
                        break
                    raise
                if not data:
                    break
                output += data
                if answered < len(answers) and answers[answered][0] in output:
                    os.write(master, answers[answered][1])
                    answered += 1
            if process.poll() is not None:
                # Drain remaining terminal output on the next iteration.
                if not select.select([master], [], [], 0)[0]:
                    break
        # Terminal EOF can precede the pnpm parent's exit by a few milliseconds.
        try:
            process.wait(timeout=max(0.1, deadline - time.monotonic()))
        except subprocess.TimeoutExpired:
            process.kill()
            raise RuntimeError("Terminal fixture timed out")
        return process.wait(), output.decode("utf-8", errors="replace")
    finally:
        if process.poll() is None:
            process.kill()
            process.wait()
        os.close(master)


url = os.environ.get("DATABASE_URL", "")
# The caller supplies its isolated, migrated test database.
from urllib.parse import urlparse
if not urlparse(url).path.endswith("_test"):
    raise RuntimeError("Dedicated test database required")

mode = os.environ["MAINTENANCE_TEST_MODE"]
if mode == "bootstrap":
    code, output = terminal(["pnpm", "exec", "tsx", "scripts/bootstrap-admin.ts"], [
        (b"Nombre del participante", b"Admin CLI ficticio\n"),
        (b"Escribe CREAR:", b"CREAR\n"),
    ])
    assert code == 0 and "Creación confirmada" in output, "Bootstrap CLI failed"
    assert "Código:" in output and "Credencial:" in output
    code, output = terminal(["pnpm", "exec", "tsx", "scripts/bootstrap-admin.ts"], [
        (b"Nombre del participante", b"\n"),
        (b"Escribe CREAR:", b"CREAR\n"),
    ])
    assert code == 1 and "Creación confirmada" not in output
    assert "Credencial:" not in output and "Código:" not in output
elif mode == "rotate":
    code, output = terminal(["pnpm", "exec", "tsx", "scripts/revoke-family.ts", "--server-stopped"])
    assert code == 0 and "Revocación familiar confirmada" in output
else:
    raise RuntimeError("Unknown terminal fixture mode")
print("Private terminal fixture passed")
