import { Button } from "@/components/ui/button";
import Link from "next/link";

export default function Page() {
  return (
    <div className="flex min-h-svh p-6">
      <div className="flex max-w-md min-w-0 flex-col gap-4 text-sm leading-loose">
        <div>
          <h1 className="font-medium">Project ready!</h1>
          <p>You may now add components and start building.</p>
          <p>We&apos;ve already added the button component for you.</p>
          <Button className="mt-2">Button</Button>
          <Link href={"/chat"}>to chat page</Link>
        </div>

        <div className="rounded-lg border p-4">
          <p className="font-medium">
            FastAPI 后端已接入（127.0.0.1:8000），试试这些接口：
          </p>
          <ul className="list-disc pl-5 font-mono text-xs text-muted-foreground">
            <li>GET /api/health</li>
            <li>POST /api/echo</li>
            <li>/docs（交互文档，仅 dev）</li>
          </ul>
        </div>

        <div className="font-mono text-xs text-muted-foreground">
          (Press <kbd>d</kbd> to toggle dark mode)
        </div>
      </div>
    </div>
  );
}
