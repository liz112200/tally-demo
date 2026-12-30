'use client';

import { BillStamp } from '@/app/_components/bill-stamp';
import { Palette } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogClose, DialogContent, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { billCollections, billDesigns, guestCopy, type BillDesign } from '@/lib/bill-design';
import { guestCheckBalance } from '@/lib/share-summary';

export function BillDesignPicker({ design, onChange, name, net }: {
  design: BillDesign;
  onChange: (value: BillDesign) => void;
  name: string;
  net: number;
}) {
  return <Dialog>
    <DialogTrigger render={<Button variant="outline" size="sm" />}>
      <Palette aria-hidden /> Bill style
    </DialogTrigger>
    <DialogContent className="bill-picker sm:max-w-3xl">
      <DialogTitle>Choose bill paper</DialogTitle>
      <div className="bill-picker-content">
        <div className="bill-proof bill-paper" data-paper={design} aria-label="Bill preview">
          <div className="bill-proof-body">
            <BillStamp />
            <h3>{guestCopy.heading(name)}</h3>
            <p>Total: <strong>{guestCheckBalance(net)} <small>{guestCopy.balance(net)}</small></strong></p>
          </div>
        </div>
        <div className="bill-swatches">
          {Object.entries(billCollections).map(([title, designs]) => (
            <fieldset key={title}>
              <legend>{title}</legend>
              <div className="bill-swatch-grid">
                {(Object.keys(designs) as BillDesign[]).map(key => <label key={key}>
                  <span className="bill-swatch-art" data-paper={key} aria-hidden="true" />
                  <span className="bill-swatch-caption">
                    <input type="radio" name="bill-paper" checked={design === key} onChange={() => onChange(key)} />
                    {billDesigns[key]}
                  </span>
                </label>)}
              </div>
            </fieldset>
          ))}
        </div>
      </div>
      <DialogClose render={<Button />}>Done</DialogClose>
    </DialogContent>
  </Dialog>;
}
