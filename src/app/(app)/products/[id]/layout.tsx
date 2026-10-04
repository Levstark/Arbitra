import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth/session";
import { userOwnsProduct } from "@/lib/services/analysis-service";

/**
 * Ownership gate for product pages. It runs before the page's loading skeleton starts streaming,
 * so a product that doesn't exist or belongs to someone else gets a real HTTP 404. The page
 * itself also re-checks ownership when it loads the data.
 */
export default async function ProductLayout({ children, params }: { children: React.ReactNode; params: Promise<{ id: string }> }) {
  const user = await requireUser();
  const { id } = await params;
  if (!(await userOwnsProduct(user.id, id))) notFound();
  return children;
}
