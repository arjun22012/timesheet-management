import { PlatformCredentials } from "./PlatformCredentials";

export function PlatformAdmin() {
  return (
    <section className="page-stack platform-admin-page">
      <div className="page-heading">
        <p className="eyebrow">Platform administration</p>
        <h1>User credentials</h1>
        <p>
          Add users, edit email or password, block, activate, or delete. Credentials only — no
          operational menus.
        </p>
      </div>
      <PlatformCredentials />
    </section>
  );
}
