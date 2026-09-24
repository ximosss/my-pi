import { Suspense } from "react";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { AppShell } from "@/components/AppShell";
import { I18nProvider } from "@/hooks/useI18n";
import { getConnection } from "@/lib/connections";
import { NONCE_REQUEST_HEADER } from "@/lib/response-security";

export default async function RemoteMyPiPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const connection = getConnection(id);
  if (!connection) notFound();
  const nonce = (await headers()).get(NONCE_REQUEST_HEADER) ?? undefined;
  const bridgeScript = `(()=>{const p=${JSON.stringify(`/api/connections/${id}/proxy`)};const local=["/api/connections","/api/remote","/api/web-auth","/api/push","/api/app-update"];const map=(value)=>{try{const u=new URL(value,location.href);if(u.origin!==location.origin||!u.pathname.startsWith("/api/")||local.some(x=>u.pathname===x||u.pathname.startsWith(x+"/")))return value;return p+u.pathname+u.search+u.hash}catch{return value}};const f=window.fetch.bind(window);window.fetch=(input,init)=>{if(input instanceof Request){const mapped=map(input.url);return f(mapped===input.url?input:new Request(mapped,input),init)}return f(map(input),init)};const E=window.EventSource;window.EventSource=class extends E{constructor(url,options){super(map(url),options)}};document.addEventListener("click",e=>{const a=e.target instanceof Element?e.target.closest("a[href]"):null;if(!a)return;const mapped=map(a.href);if(mapped===a.href)return;e.preventDefault();if(a.target==="_blank")window.open(mapped,"_blank","noopener");else location.href=mapped},true);})();`;
  return (
    <div className="remote-app-shell">
      <script nonce={nonce} dangerouslySetInnerHTML={{ __html: bridgeScript }} />
      <div className="remote-connection-bar">
        <span className="connections-status-dot is-connected" />
        <strong>{connection.name}</strong>
        <span>{connection.host}</span>
        <form method="get" action="/"><button type="submit">Local My pi</button></form>
      </div>
      <div className="remote-app-content">
        <Suspense>
          <I18nProvider>
            <AppShell />
          </I18nProvider>
        </Suspense>
      </div>
    </div>
  );
}
