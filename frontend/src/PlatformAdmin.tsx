import { PlatformCredentials } from "./PlatformCredentials";

export function PlatformAdmin() {
  return (
    <section className="page-stack">
      <div className="page-heading">
        <p className="eyebrow">Platform administration</p>
        <h1>User credentials</h1>
        <p>
          Credentials-only console: manage company logins and employee accounts. Block, activate,
          edit email or password, add users, and delete credentials — nothing else.
        </p>
      </div>
      <PlatformCredentials />
    </section>
  );
}
