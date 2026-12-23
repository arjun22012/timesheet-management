import { Link } from "react-router";

/** Quiet public brand on signed-out pages. Not a top bar. */
export function PublicReturn() {
  return (
    <p className="public-return">
      <Link to="/" className="public-return-brand">
        GFT <span>Connect</span>
      </Link>
    </p>
  );
}

/** Screen-level home control for signed-out pages other than portal home. */
export function PublicHomeIcon() {
  return (
    <Link to="/" className="public-home-icon" aria-label="Home">
      <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
        <path
          d="M3 10.5 12 3l9 7.5V21a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1v-9.5z"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinejoin="round"
        />
      </svg>
    </Link>
  );
}
