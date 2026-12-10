import React from 'react';

// Banner de estado (por ejemplo, API caida). No rompe la app.
export default function Banner({ children }) {
  if (!children) return null;
  return <div className="banner">{children}</div>;
}
