import { useEffect, useState } from 'react';
import { type Account, formatMoney } from '../data';
import { Button } from './Button';
import { Stat } from './Stat';

export function Dashboard() {
  const [account, setAccount] = useState<Account | null>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    fetch('/api/account.json')
      .then((response) => response.json())
      .then(setAccount);
  }, []);

  if (!account) return <p className="muted">Loading your account…</p>;

  return (
    <section className="dashboard" id="dashboard">
      <h2>Welcome back, {account.name}</h2>
      <p className="muted">{`${account.invoicesDue} invoices are due this week`}</p>

      <div className="stats">
        <Stat label="Accounts Receivable" hint="What customers owe you right now." value={formatMoney(account.receivable)} />
        <Stat label="Open invoices" hint="Invoices that are awaiting payment." value={String(account.invoices.length)} />
      </div>

      <table className="invoices">
        <thead>
          <tr>
            <th>Invoice</th>
            <th>Customer</th>
            <th>Amount</th>
          </tr>
        </thead>
        <tbody>
          {account.invoices.map((invoice) => (
            <tr key={invoice.id}>
              <td>{invoice.id}</td>
              <td>{invoice.customer}</td>
              <td>{formatMoney(invoice.amount)}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <Button onClick={() => setOpen(true)}>Send reminders</Button>

      {open && (
        <div className="dialog-backdrop" onClick={() => setOpen(false)}>
          <div className="dialog" role="dialog" onClick={(event) => event.stopPropagation()}>
            <h3>Are you sure you want to proceed?</h3>
            <p>
              This action will send a reminder to all customers with outstanding invoices. Please note that this
              cannot be undone.
            </p>
            <div className="dialog-actions">
              <Button variant="ghost" onClick={() => setOpen(false)}>
                Cancel
              </Button>
              <Button onClick={() => setOpen(false)}>Confirm</Button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
