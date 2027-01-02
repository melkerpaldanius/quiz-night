import { useEffect, useState } from "react";

type Step = "email" | "verify" | "reset-request" | "reset" | "done";
type CodeKind = "verify" | "reset";
const options = () => ({ credentials: "omit" as const, redirect: "error" as const,
  signal: AbortSignal.timeout(10_000), disableSignal: true, retry: 0 });
const client = async (url: string) => (await import("./neonEnrollmentSdk.ts")).createAuthClient(url);

function useRecovery(baseUrl: string) {
  const [step, setStep] = useState<Step>("email");
  const [email, setEmail] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [nextSend, setNextSend] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (nextSend <= now) return;
    const timer = setTimeout(() => setNow(Date.now()), 1000);
    return () => clearTimeout(timer);
  }, [nextSend, now]);
  const cooldown = Math.max(0, Math.ceil((nextSend - now) / 1000));
  async function send(kind: CodeKind, address = email) {
    if (Date.now() < nextSend) { setMessage("Please wait before requesting another code."); return; }
    const current = Date.now();
    setBusy(true); setNow(current); setNextSend(current + 60_000);
    try {
      const auth = await client(baseUrl);
      if (kind === "verify") await auth.emailOtp.sendVerificationOtp({ email: address, type: "email-verification", fetchOptions: options() });
      else await auth.forgetPassword.emailOtp({ email: address, fetchOptions: options() });
    } catch {
      // Use the same response for unknown addresses and delivery failures.
    } finally {
      setEmail(address); setStep(kind); setBusy(false);
      setMessage(`If the address can receive a ${kind === "verify" ? "verification" : "reset"} code, one will be sent.`);
    }
  }
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    if (step === "email") { await send("reset", email.trim()); return; }
    const data = new FormData(form);
    const code = String(data.get("code") ?? "");
    const password = String(data.get("password") ?? "");
    const field = form.elements.namedItem("password");
    if (field instanceof HTMLInputElement) field.value = "";
    setBusy(true); setMessage("");
    try {
      const auth = await client(baseUrl);
      if (step === "verify") {
        const result = await auth.emailOtp.verifyEmail({ email, otp: code, fetchOptions: options() });
        if (result.error || result.data?.token !== null || result.data?.user?.emailVerified !== true) throw Error("Verification failed");
        setStep("reset-request"); setNextSend(0);
        setMessage("Email verified. Request a new password reset code.");
      } else if (step === "reset") {
        const result = await auth.emailOtp.resetPassword({ email, otp: code, password, fetchOptions: options() });
        if (result.error || result.data?.success !== true) throw Error("Reset failed");
        setStep("done"); setMessage("Password set. Sign in to continue.");
      }
    } catch { setMessage("Could not use this code. It may be incorrect or expired; check it or request a new code."); }
    finally { setBusy(false); }
  }
  return { step, email, setEmail, message, busy, cooldown, submit, send };
}

export function HostRecovery({ baseUrl, back }: { baseUrl: string; back: () => void }) {
  const { step, email, setEmail, message, busy, cooldown, submit, send } = useRecovery(baseUrl);
  return <main className="study auth-card"><h1>Set or reset password</h1>
    {message && <p role="status">{message}</p>}
    {step === "email" && <form className="host-sign-in" onSubmit={(event) => void submit(event)}>
      <label>Email <input name="email" type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} required /></label>
      <button disabled={busy} type="submit">Send password reset code</button>
      <button className="secondary" disabled={busy} type="button" onClick={(event) => { if (event.currentTarget.form?.reportValidity()) void send("verify", email.trim()); }}>Verify email first</button>
    </form>}
    {(step === "verify" || step === "reset") && <form className="host-sign-in" onSubmit={(event) => void submit(event)}>
      <p>Enter the {step === "verify" ? "verification" : "password reset"} code sent to {email}.</p>
      <label>{step === "verify" ? "Verification code" : "Password reset code"} <input name="code" inputMode="numeric" autoComplete="one-time-code" required /></label>
      {step === "reset" && <label>New password <input name="password" type="password" autoComplete="new-password" required /></label>}
      <button disabled={busy} type="submit">{step === "verify" ? "Verify email" : "Set password"}</button>
      <button className="secondary" disabled={busy || cooldown > 0} type="button" onClick={() => void send(step)}>Request another {step === "verify" ? "verification" : "reset"} code{cooldown > 0 ? ` (${cooldown}s)` : ""}</button>
    </form>}
    {step === "reset-request" && <button disabled={busy} onClick={() => void send("reset")}>Send password reset code</button>}
    <button className={step === "done" ? undefined : "secondary"} onClick={back}>Back to sign in</button>
    <p><a href="/?pin=">Join a game as a guest</a></p>
  </main>;
}
