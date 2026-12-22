import { Link } from "react-router";

/** Quiet public way back to the portal home. Not a top bar. */
export function PublicReturn() {
  return (
    <p className="public-return">
      <Link to="/" className="public-return-brand">
        GFT <span>Connect</span>
      </Link>
      <Link to="/" className="public-return-back">
        Back to portal home
      </Link>
    </p>
  );
}
