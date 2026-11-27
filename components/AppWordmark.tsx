import { APP_NAME } from "@/lib/app-brand";

export function AppWordmark({ large = false }: { large?: boolean }) {
  return <span className={large ? "app-wordmark is-large" : "app-wordmark"}>
    <span aria-hidden="true" className="app-wordmark-symbol">π</span>
    <span>{APP_NAME}</span>
  </span>;
}
