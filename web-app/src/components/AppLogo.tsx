/** Keep the approved lettering in its original 184 × 28 coordinate system.
 * The transparent leading slot takes the original PNG mark. */
export function AppLogo() {
  return (
    <span className="sidebar-wordmark">
      <img
        src="/images/atomic-chat-sidebar-logo.svg"
        className="sidebar-lettering"
        width={184}
        height={28}
        alt="Atomic Chat"
        draggable={false}
      />
      <img
        src="/images/transparent-logo.png"
        className="sidebar-brand-mark"
        alt=""
        width={28}
        height={28}
        draggable={false}
      />
    </span>
  )
}
