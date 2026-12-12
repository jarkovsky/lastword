export interface Feature {
  title: string;
  body: string;
}

export const features: Feature[] = [
  {
    title: 'Seamless invoicing',
    body: 'Effortlessly create stunning invoices that elevate your brand and delight your customers.',
  },
  {
    title: 'Powerful insights',
    body: 'Unlock actionable insights with our cutting-edge analytics and take your business to the next level.',
  },
  {
    title: 'Robust integrations',
    body: 'Seamlessly connect with the tools you already love and supercharge your workflow.',
  },
];

export interface Invoice {
  id: string;
  customer: string;
  amount: number;
}

export interface Account {
  name: string;
  receivable: number;
  invoicesDue: number;
  invoices: Invoice[];
}

export function formatMoney(amount: number): string {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(amount);
}
