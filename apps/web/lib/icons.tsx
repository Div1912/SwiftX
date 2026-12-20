// Small stroked icon set for the app shell (1em, inherits colour). No icon library.
const P: Record<string, string> = {
  home: "M4 11.5 12 5l8 6.5M6 10v9h12v-9",
  borrow: "M12 19V6m0 0-5 5m5-5 5 5M5 20h14",
  repay: "M12 5v13m0 0-5-5m5 5 5-5M5 4h14",
  pay: "M4 12 20 5l-6 15-3-6-7-2Z",
  switch: "M5 8h12m0 0-3-3m3 3-3 3M19 16H7m0 0 3-3m-3 3 3 3",
  credit: "M4 7.5A2.5 2.5 0 0 1 6.5 5h11A2.5 2.5 0 0 1 20 7.5v9a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 16.5v-9ZM4 10h16M7.5 15h3",
  activity: "M4 12h4l2.5-6 3 12 2.5-6H20",
  proof: "m5 12.5 4.5 4.5L19 7.5",
  logout: "M14 5h4a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1h-4M10 8l-4 4 4 4M6 12h9",
  business: "M4 20V6l8-2v16M12 9h8v11M3 20h18M7 9h2M7 13h2M15 13h2M15 16h2",
  privatecard: "M12 19H5.5A2.5 2.5 0 0 1 3 16.5v-9A2.5 2.5 0 0 1 5.5 5h11A2.5 2.5 0 0 1 19 7.5V10M3 10h16M15 17h6v4h-6v-4Zm1.5 0v-1.5a1.5 1.5 0 0 1 3 0V17",
  arrow: "M7 17 17 7M9 7h8v8",
  check: "m5 12.5 4.5 4.5L19 7.5",
  buy: "M12 7v10M7 12h10M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Z",
  swap: "M7 7h11m0 0-3-3m3 3-3 3M17 17H6m0 0 3 3m-3-3 3-3",
  bridge: "M3 17h18M5 17v-4a7 7 0 0 1 14 0v4M9 17v-3M15 17v-3M3 9h2M19 9h2",
  chevron: "m9 6 6 6-6 6",
  user: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM4.5 20a7.5 7.5 0 0 1 15 0",
};
export function Icon({ name }: { name: keyof typeof P | string }) {
  return (
    <svg className="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={P[name] ?? P.home} /></svg>
  );
}
