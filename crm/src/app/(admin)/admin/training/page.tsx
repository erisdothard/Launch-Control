import AdminHeader from "@/components/admin/AdminHeader";
import { listApprovedEmails, listTraining } from "@/lib/store/training";
import TrainingClient from "./TrainingClient";

export default async function TrainingPage() {
  const [items, approved] = await Promise.all([listTraining(), listApprovedEmails()]);

  return (
    <>
      <AdminHeader
        title="Training"
        subtitle="What the AI reads before it writes any email: how we describe ourselves, how we sound, examples to learn from, and corrections to remember. Changes apply to the next emails it writes."
      />
      <TrainingClient items={items} approved={approved} />
    </>
  );
}
