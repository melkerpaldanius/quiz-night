import { useEffect, useState } from "react";

const options = () => ({ credentials: "omit" as const, redirect: "error" as const,
  signal: AbortSignal.timeout(10_000), disableSignal: true, retry: 0 });
const enrollmentClient = async (baseUrl: string) => (await import("./neonEnrollmentSdk.ts")).createAuthClient(baseUrl);

function EnrollmentFields({ step, email, setEmail }: {
  step: "signup" | "verify"; email: string; setEmail: (email: string) => void;
}) {
  return step === "signup" ? <>
    <label>Email <input name="email" type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} required /></label>
    <label>Password <input name="password" type="password" autoComplete="new-password" required /></label>
  </> : <>
    <p>Enter the code sent to {email}. If you already have an account, sign in instead.</p>
    <label>Verification code <input name="code" inputMode="numeric" autoComplete="one-time-code" required /></label>
  </>;
}

export function HostEnrollment({ baseUrl, back }: { baseUrl: string; back: () => void }) {
  const [email, setEmail] = useState("");
  const [step, setStep] = useState<"signup" | "verify" | "complete">("signup");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [cooldown, setCooldown] = useState(0);
  useEffect(() => {
    if (!cooldown) return;
    const timer = setTimeout(() => setCooldown((value) => value - 1), 1000);
    return () => clearTimeout(timer);
  }, [cooldown]);
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const address = String(data.get("email") ?? email).trim();
    const password = String(data.get("password") ?? "");
    const code = String(data.get("code") ?? "");
    const field = form.elements.namedItem("password");
    if (field instanceof HTMLInputElement) field.value = "";
    setBusy(true); setMessage("");
    try {
      const client = await enrollmentClient(baseUrl);
      if (step === "signup") {
        const result = await client.signUp.email({ email: address, password, name: "Quiz host", fetchOptions: options() });
        if (result.error || result.data?.token !== null || result.data?.user?.emailVerified !== false)
          throw Error("Registration failed");
        setEmail(address); setCooldown(60); setStep("verify");
      } else {
        const result = await client.emailOtp.verifyEmail({ email, otp: code, fetchOptions: options() });
        if (result.error || result.data?.token !== null || result.data?.user?.emailVerified !== true)
          throw Error("Verification failed");
        setStep("complete");
      }
    } catch { setMessage("Could not complete the request. Try again, or request another code."); }
    finally { setBusy(false); }
  }
  async function resend() {
    setBusy(true); setMessage(""); setCooldown(60);
    try {
      const result = await (await enrollmentClient(baseUrl)).emailOtp.sendVerificationOtp({ email, type: "email-verification", fetchOptions: options() });
      if (result.error) throw Error("Request failed");
      setMessage("If the address can be verified, a code will be sent.");
    } catch { setMessage("Could not request a code. Try again later."); }
    finally { setBusy(false); }
  }
  return <main className="study auth-card"><h1>Create host account</h1>
    {message && <p role="status">{message}</p>}
    {step === "complete" ? <p>Email verified. Sign in to continue.</p> :
      <form className="host-sign-in" onSubmit={(event) => void submit(event)}>
        <EnrollmentFields step={step} email={email} setEmail={setEmail} />
        <button disabled={busy} type="submit">{step === "signup" ? "Create account" : "Verify email"}</button>
      </form>}
    {step === "signup" && <button className="secondary" disabled={busy || !email.includes("@")} onClick={() => { setStep("verify"); setMessage(""); }}>Enter a code instead</button>}
    {step === "verify" && <button className="secondary" disabled={busy || cooldown > 0} onClick={() => void resend()}>{cooldown ? `Request another code (${cooldown}s)` : "Request another code"}</button>}
    <button className="secondary" onClick={back}>Back to sign in</button>
    <p><a href="/?pin=">Join a game as a guest</a></p>
  </main>;
}
