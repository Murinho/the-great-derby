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
elif mode == "promote":
    actor_code = os.environ["FIXTURE_ADMIN_CODE"]
    actor_pin = os.environ["FIXTURE_ADMIN_PIN"]
    target_code = os.environ["FIXTURE_TARGET_CODE"]
    target_id = os.environ["FIXTURE_TARGET_ID"]
    prompts = [
        (b"Tu c\xc3\xb3digo de administrador (oculto):", (actor_code + "\n").encode()),
        (b"Tu credencial de administrador (oculta):", (actor_pin + "\n").encode()),
        (b"recibir\xc3\xa1 acceso admin (oculto):", (target_code + "\n").encode()),
    ]
    code, output = terminal(["pnpm", "auth:promote-admin", "--check"], prompts)
    assert code == 0 and "Rol actual: player" in output, "Player role check failed"
    assert "Para confirmar escribe" not in output and "Nueva credencial:" not in output
    assert actor_code not in output and actor_pin not in output and target_code not in output
    code, output = terminal(["pnpm", "auth:promote-admin"], prompts + [
        (b"Para confirmar escribe", b"CANCELAR\n"),
    ])
    assert code == 0 and "Cancelado" in output, "Promotion cancellation failed"
    assert actor_code not in output and actor_pin not in output and target_code not in output
    code, output = terminal(["pnpm", "auth:promote-admin"], prompts + [
        (b"Para confirmar escribe", ("PROMOVER " + target_id + "\n").encode()),
    ])
    assert code == 0 and "Promoción confirmada" in output, "Promotion CLI failed"
    before_delivery = output.split("Promoción confirmada")[0]
    assert actor_code not in output and actor_pin not in output
    assert target_code not in before_delivery
    assert "Nueva credencial:" in output
    import re
    credential = re.search(r"Nueva credencial: ([A-Za-z0-9_-]{32})", output)
    assert credential is not None, "Missing confirmed credential"
    assert credential.group(1) not in before_delivery
    code, output = terminal(["pnpm", "auth:promote-admin", "--check"], prompts)
    assert code == 0 and "Rol actual: admin" in output, "Admin role check failed"
    assert "Para confirmar escribe" not in output and "Nueva credencial:" not in output
    assert actor_code not in output and actor_pin not in output and target_code not in output
else:
    raise RuntimeError("Unknown terminal fixture mode")
print("Private terminal fixture passed")
