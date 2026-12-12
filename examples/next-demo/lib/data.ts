export interface Plan {
  name: string;
  price: string;
  pitch: string;
  cta: string;
}

export const plans: Plan[] = [
  {
    name: 'Starter',
    price: '$0',
    pitch: 'Perfect for individuals who are just getting started on their journey.',
    cta: 'Start for free',
  },
  {
    name: 'Growth',
    price: '$29',
    pitch: 'Take your business to the next level with powerful features and robust tools.',
    cta: 'Start your trial',
  },
  {
    name: 'Scale',
    price: '$99',
    pitch: 'An enterprise-grade solution designed to supercharge teams of any size.',
    cta: 'Contact sales',
  },
];

/** Stands in for a database: these values are not written in any component. */
export async function loadTeam(): Promise<{ owner: string; seats: number; members: string[] }> {
  const raw = '{"owner":"Dana","seats":12,"members":["Dana Whitfield","Luis Ortega","Priya Raman"]}';
  return JSON.parse(raw);
}
