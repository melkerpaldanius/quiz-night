import { useState } from "react";

type Step = "email" | "verify" | "reset" | "done";
const options = () => ({ credentials: "omit" as const, redirect: "error" as const,
  signal: AbortSignal.timeout(10_000), disableSignal: true, retry: 0 });
const client = async (url: string) => (await import("./neonEnrollmentSdk.ts")).createAuthClient(url);

function RecoveryFields({ step, email, setEmail }: {
  step: Exclude<Step, "done">; email: string; setEmail: (value: string) => void;
}) {
  if (step === "email") return <label>Email <input name="email" type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} required /></label>;
  return <>
    <p>Enter the {step === "verify" ? "verification" : "password reset"} code sent to {email}.</p>
    <label>Code <input name="code" inputMode="numeric" autoComplete="one-time-code" required /></label>
    {step === "reset" && <label>New password <input name="password" type="password" autoComplete="new-password" required /></label>}
  </>;
}

export function HostRecovery({ baseUrl, back }: { baseUrl: string; back: () => void }) {
  const [step, setStep] = useState<Step>("email");
  const [email, setEmail] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [nextSend, setNextSend] = useState(0);
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const code = String(data.get("code") ?? "");
    const password = String(data.get("password") ?? "");
    const field = form.elements.namedItem("password");
    if (field instanceof HTMLInputElement) field.value = "";
    setBusy(true); setMessage("");
    try {
      const auth = await client(baseUrl);
      if (step === "email") {
        await auth.emailOtp.sendVerificationOtp({ email: email.trim(), type: "email-verification", fetchOptions: options() }).catch(() => undefined);
        setEmail(email.trim()); setStep("verify"); setNextSend(Date.now() + 60_000);
        setMessage("If the address can be verified, a code will be sent.");
      } else if (step === "verify") {
        const result = await auth.emailOtp.verifyEmail({ email, otp: code, fetchOptions: options() });
        if (result.error || result.data?.token !== null || result.data?.user?.emailVerified !== true) throw Error("Verification failed");
        setStep("reset"); setNextSend(0);
        setMessage("Email verified. Request a password reset code.");
      } else if (step === "reset") {
        const result = await auth.emailOtp.resetPassword({ email, otp: code, password, fetchOptions: options() });
        if (result.error || result.data?.success !== true) throw Error("Reset failed");
        setStep("done"); setMessage("Password set. Sign in to continue.");
      }
    } catch { setMessage("Could not complete the request. Check the code and try again."); }
    finally { setBusy(false); }
  }
  async function sendCode() {
    if (Date.now() < nextSend) { setMessage("Please wait before requesting another code."); return; }
    setBusy(true); setNextSend(Date.now() + 60_000);
    try {
      const auth = await client(baseUrl);
      if (step === "verify") await auth.emailOtp.sendVerificationOtp({ email, type: "email-verification", fetchOptions: options() });
      else await auth.forgetPassword.emailOtp({ email, fetchOptions: options() });
      setMessage("If the address can receive a code, one will be sent.");
    } catch { setMessage("If the address can receive a code, one will be sent."); }
    finally { setBusy(false); }
  }
  return <main className="study"><h1>Set or reset password</h1>
    {message && <p role="status">{message}</p>}
    {step !== "done" && <form className="host-sign-in" onSubmit={(event) => void submit(event)}>
      <RecoveryFields step={step} email={email} setEmail={setEmail} />
      <button disabled={busy} type="submit">{step === "email" ? "Send verification code" : step === "verify" ? "Verify email" : "Set password"}</button>
    </form>}
    {(step === "verify" || step === "reset") && <button disabled={busy} onClick={() => void sendCode()}>{step === "verify" ? "Resend verification code" : "Send reset code"}</button>}
    <button className="secondary" onClick={back}>Back to sign in</button>
    <p><a href="/?pin=">Join a game as a guest</a></p>
  </main>;
}
