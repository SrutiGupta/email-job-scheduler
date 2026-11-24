import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { format } from "date-fns";
import { toast } from "sonner";
import { AttachmentSection } from "@/components/compose/AttachmentSection";
import { FormRow } from "@/components/compose/FormRow";
import { NumberBox } from "@/components/compose/NumberBox";
import { RecipientField } from "@/components/compose/RecipientField";
import { RichTextEditor } from "@/components/compose/RichTextEditor";
import { SendLaterPopover } from "@/components/compose/SendLaterPopover";
import { PageHeader } from "@/components/layout/PageHeader";
import { Button } from "@/components/ui/Button";
import { useCurrentUser } from "@/hooks/useAuth";
import { useScheduleEmails, useSenders } from "@/hooks/useEmails";
import { errorMessage } from "@/lib/api";
import { validateComposeForm, type ComposeFormValues } from "@/lib/composeValidation";
import type { EmailAttachment, ScheduleRequest } from "@/types/api";

type ComposeForm = ComposeFormValues;

const initialForm: ComposeForm = {
  senderId: "",
  recipients: [],
  subject: "",
  body: "",
  delaySeconds: "",
  hourlyLimit: "",
  sendAt: null,
  attachments: [],
};

export function ComposePage() {
  const navigate = useNavigate();
  const { data: user } = useCurrentUser();
  const senders = useSenders();
  const schedule = useScheduleEmails();
  const [form, setForm] = useState<ComposeForm>(initialForm);

  // Filter senders so only the logged-in user's email appears
  const activeSenders = (senders.data ?? []).filter(
    (s) => !user?.email || s.email.toLowerCase() === user.email.toLowerCase(),
  );

  const set = <K extends keyof ComposeForm>(key: K, value: ComposeForm[K]) =>
    setForm((f) => ({ ...f, [key]: value }));

  // Default to the user's sender once loaded.
  useEffect(() => {
    if (!form.senderId && activeSenders.length) {
      set("senderId", activeSenders[0].id);
    }
  }, [activeSenders, form.senderId]);

  const submit = () => {
    const problem = validateComposeForm(form);
    if (problem) {
      toast.error(problem);
      return;
    }

    const body: ScheduleRequest = {
      senderId: form.senderId,
      recipients: form.recipients,
      subject: form.subject.trim(),
      body: form.body,
      startAt: (form.sendAt ?? new Date()).toISOString(),
      delaySeconds: Number(form.delaySeconds || 0),
      hourlyLimit: Number(form.hourlyLimit),
      attachments: form.attachments?.length ? form.attachments : undefined,
    };

    schedule.mutate(body, {
      onSuccess: (res) => {
        toast.success(
          `Scheduled ${res.count.toLocaleString()} email${res.count === 1 ? "" : "s"}, first one ${format(new Date(res.firstSendAt), "EEE h:mm a")}`,
        );
        navigate("/scheduled");
      },
      onError: (err) => toast.error(errorMessage(err)),
    });
  };

  return (
    <div className="h-full overflow-y-auto">
      <PageHeader
        title="Compose New Email"
        backTo="/scheduled"
        actions={
          <>
            {form.sendAt && (
              <span className="hidden text-xs text-brand sm:inline">{format(form.sendAt, "EEE, MMM d · h:mm a")}</span>
            )}
            <SendLaterPopover value={form.sendAt} onChange={(v) => set("sendAt", v)} />
            <Button variant="outline" size="sm" loading={schedule.isPending} onClick={submit}>
              {form.sendAt ? "Send Later" : "Send"}
            </Button>
          </>
        }
      />

      <form
        className="mx-auto flex max-w-[860px] flex-col gap-1 px-6 pt-4 pb-16"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <FormRow label="From" htmlFor="from" bordered={false}>
          <select
            id="from"
            value={form.senderId}
            onChange={(e) => set("senderId", e.target.value)}
            disabled={senders.isPending}
            className="h-9 max-w-xs rounded-lg bg-field px-2.5 text-sm outline-none focus:ring-2 focus:ring-brand/30"
          >
            {senders.isPending && <option>Loading senders…</option>}
            {!senders.isPending && activeSenders.length === 0 && (
              <option value="">{user?.email ?? "No sender configured"}</option>
            )}
            {activeSenders.map((s) => (
              <option key={s.id} value={s.id} title={s.name}>
                {s.email}
              </option>
            ))}
          </select>
        </FormRow>

        <FormRow label="To" htmlFor="to">
          <RecipientField id="to" recipients={form.recipients} onChange={(v) => set("recipients", v)} />
        </FormRow>

        <FormRow label="Subject" htmlFor="subject">
          <input
            id="subject"
            value={form.subject}
            onChange={(e) => set("subject", e.target.value)}
            placeholder="Subject"
            maxLength={300}
            className="h-10 w-full bg-transparent text-sm outline-none placeholder:text-[#b5b5b5]"
          />
        </FormRow>

        <div className="flex flex-wrap items-center gap-6 py-3">
          <NumberBox
            id="delay"
            label="Delay between 2 emails"
            value={form.delaySeconds}
            onChange={(v) => set("delaySeconds", v)}
            suffix="sec"
            max={3600}
          />
          <NumberBox
            id="hourly"
            label="Hourly Limit"
            value={form.hourlyLimit}
            onChange={(v) => set("hourlyLimit", v)}
            max={10000}
          />
        </div>

        <RichTextEditor value={form.body} onChange={(v) => set("body", v)} />

        <AttachmentSection
          attachments={form.attachments ?? []}
          onChange={(v) => set("attachments", v as EmailAttachment[])}
        />
      </form>
    </div>
  );
}
