"use client";
import { MessageCircle } from "lucide-react";
import { useState } from "react";
import { MaskedPhone } from "@/components/crm/masked-phone";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTrigger } from "@/components/ui/dialog";
import { Field, Input } from "@/components/ui/input";
import { Menu, MenuContent, MenuItem, MenuLabel, MenuTrigger } from "@/components/ui/menu";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

export function InteractiveSamples() {
  const [on, setOn] = useState(true);
  const [called, setCalled] = useState(false);
  return (
    <div className="grid gap-6 md:grid-cols-2">
      <div className="space-y-4">
        <Tabs defaultValue="details">
          <TabsList>
            <TabsTrigger value="details">Details</TabsTrigger>
            <TabsTrigger value="activity">Activity</TabsTrigger>
            <TabsTrigger value="matches">Matches</TabsTrigger>
            <TabsTrigger value="documents">Documents</TabsTrigger>
          </TabsList>
          <TabsContent value="details" className="text-ink-soft pt-3 text-[14px]">
            Tabs as used on the lead detail page.
          </TabsContent>
          <TabsContent value="activity" className="text-ink-soft pt-3 text-[14px]">
            Activity timeline goes here.
          </TabsContent>
          <TabsContent value="matches" className="text-ink-soft pt-3 text-[14px]">
            Matching units go here.
          </TabsContent>
          <TabsContent value="documents" className="text-ink-soft pt-3 text-[14px]">
            Documents go here.
          </TabsContent>
        </Tabs>
        <label className="flex items-center gap-3 text-[14px]">
          <Switch checked={on} onCheckedChange={setOn} aria-label="Sample switch" /> Switch (
          {on ? "on" : "off"})
        </label>
      </div>
      <div className="flex flex-wrap items-start gap-3">
        <Dialog>
          <DialogTrigger asChild>
            <Button variant="secondary">Open dialog</Button>
          </DialogTrigger>
          <DialogContent
            title="Invite a team member"
            description="Dialogs use glass-shine on a dimmed backdrop."
          >
            <Field label="Email" htmlFor="design-email">
              <Input id="design-email" placeholder="name@yourfirm.in" />
            </Field>
            <Button className="mt-4 w-full">Send invite</Button>
          </DialogContent>
        </Dialog>
        <Menu>
          <MenuTrigger asChild>
            <Button variant="outline">Open menu</Button>
          </MenuTrigger>
          <MenuContent>
            <MenuLabel>Change stage</MenuLabel>
            <MenuItem>New</MenuItem>
            <MenuItem>Site visit</MenuItem>
            <MenuItem>Won</MenuItem>
          </MenuContent>
        </Menu>
        <div className="w-full space-y-2">
          <p className="text-ink-muted text-[12px]">
            Masked phone (telecaller view) with click-to-call:
          </p>
          <MaskedPhone display="98XXXXXX21" masked onCall={() => setCalled(true)} />
          {called ? (
            <p className="text-brand-700 text-[12px]" role="status">
              The server would bridge this call (M4).
            </p>
          ) : null}
          <p className="text-ink-muted text-[12px]">Full number (agent view):</p>
          <MaskedPhone display="+91 98765 43221" masked={false} />
          <Button variant="whatsapp" size="sm">
            <MessageCircle aria-hidden /> WhatsApp
          </Button>
        </div>
      </div>
    </div>
  );
}
