import {
  cloneElement,
  useEffect,
  useId,
  useMemo,
  useState,
  type ChangeEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactElement,
  type ReactNode,
} from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  AudioLines,
  Boxes,
  Check,
  Clock3,
  Copy,
  Download,
  ExternalLink,
  FileAudio,
  Globe,
  Image,
  Inbox,
  Loader2,
  Mic,
  MoreHorizontal,
  Play,
  Plug,
  Search,
  Split,
  Trash2,
} from "lucide-react";
import { api, type Account, type Provider, type ProviderModel } from "../lib/api";
import { cn } from "@/lib/utils";
import { questionsToRows, rowsToQuestions, type QuestionRow, type QuestionType } from "../lib/systemone";
import { ProviderLogo } from "../components/ProviderLogo";
import { useToast } from "../components/Toast";
import { CodeBlock } from "../components/ui/code-block";
import { useConfirm } from "../components/ui/confirm-dialog";
import { Badge, Button, ErrorBanner, Glyph, Input, Kpi, KpiGrid, Modal, ModalFooter, SectionTitle, Select, Skeleton, TablePagination, Toggle, useClientPagination, EmptyState } from "../components/ui";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "../components/ui/dropdown-menu";
import { Segmented } from "./settings/shared";
import { ICONS } from "../lib/icons";

type Tab = "accounts" | "models" | "playground";
type Capability = "embedding" | "image" | "tts" | "stt" | "search" | "fetch" | "system_one";

const kindMeta: Record<Capability, { label: string; short: string; icon: typeof Image }> = {
  embedding: { label: "Embeddings", short: "Embeddings", icon: Boxes },
  image: { label: "Image generation", short: "Image", icon: Image },
  tts: { label: "Text-to-speech", short: "Text-to-speech", icon: AudioLines },
  stt: { label: "Speech-to-text", short: "Speech-to-text", icon: Mic },
  search: { label: "Web search", short: "Web search", icon: Search },
  fetch: { label: "Web fetch", short: "Web fetch", icon: Globe },
  system_one: { label: "System One", short: "System One", icon: Split },
};
const CAPABILITIES = Object.keys(kindMeta) as Capability[];

function isCapability(k: string | undefined): k is Capability {
  return !!k && k in kindMeta;
}

export function MediaProviderDetailPage() {
  const { kind, id } = useParams<{ kind: string; id: string }>();
  const qc = useQueryClient();
  const toast = useToast();
  const confirm = useConfirm();
  const [params, setParams] = useSearchParams();
  const [addOpen, setAddOpen] = useState(false);

  const providers = useQuery({ queryKey: ["providers"], queryFn: () => api.providers() });
  const accounts = useQuery({ queryKey: ["accounts"], queryFn: () => api.listAccounts() });
  const models = useQuery({
    queryKey: ["provider-models", id],
    queryFn: () => api.providerModels(id!),
    enabled: !!id,
    staleTime: 60_000,
  });

  const provider = providers.data?.providers.find((p) => p.id === id);
  const myAccounts = (accounts.data?.accounts ?? []).filter((a) => a.provider === id);
  const modelList = models.data?.models ?? [];

  const remove = useMutation({
    mutationFn: (accountId: string) => api.deleteAccount(accountId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["accounts"] });
      toast.success("Account removed", "The upstream credential has been deleted and encrypted secrets purged.");
    },
    onError: (e: Error) => toast.error("Account removal failed", e.message),
  });

  const toggleAccount = useMutation({
    mutationFn: ({ accId, disabled }: { accId: string; disabled: boolean }) =>
      api.updateAccount(accId, { disabled }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["accounts"] }),
  });

  const metaKind: Capability = isCapability(kind) ? kind : "embedding";
  const meta = kindMeta[metaKind];
  // Search and fetch providers have no model catalog worth listing.
  const showModels = kind !== "search" && kind !== "fetch";
  const rawTab = params.get("tab") as Tab | null;
  const tab: Tab = rawTab === "playground" || (rawTab === "models" && showModels) ? rawTab : "accounts";
  const setTab = (t: Tab) =>
    setParams((p) => {
      if (t === "accounts") p.delete("tab");
      else p.set("tab", t);
      return p;
    }, { replace: true });

  if (providers.isLoading) {
    return (
      <div className="space-y-4" aria-busy="true" aria-label="Loading provider">
        <Skeleton className="h-5 w-40" />
        <Skeleton className="h-14 w-full rounded-2xl" />
        <Skeleton className="h-64 w-full rounded-2xl" />
      </div>
    );
  }

  if (!provider) {
    return (
      <EmptyState
        variant="card"
        titleAs="h1"
        title="This provider doesn't exist"
        action={<Link to={`/media/${kind}`} className="rounded-md text-[13px] font-medium text-link hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-ring">Back to {meta.label.toLowerCase()}</Link>}
      />
    );
  }

  const isNoAuth = provider.auth_kind === "none" || provider.auth_modes.includes("none");
  const connectLabel = isNoAuth ? "Connect" : "Add account";
  const canPlay = provider.drivable && myAccounts.length > 0;

  const removeOne = async (a: Account) => {
    const ok = await confirm({
      title: `Remove ${a.label || provider.display_name}?`,
      description: `Requests for ${provider.display_name} stop using this account and its encrypted credentials are purged. This cannot be undone.`,
      confirmLabel: "Remove account",
      tone: "danger",
    });
    if (ok) remove.mutate(a.id);
  };

  const tabs: [Tab, string, number | null][] = [
    ["accounts", "Accounts", myAccounts.length],
    ...(showModels ? ([["models", "Models", modelList.length]] as [Tab, string, number | null][]) : []),
    ["playground", "Playground", null],
  ];

  const onTabKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (!["ArrowRight", "ArrowLeft", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const i = tabs.findIndex(([v]) => v === tab);
    const n = tabs.length;
    const next =
      event.key === "Home" ? 0 : event.key === "End" ? n - 1 : (i + (event.key === "ArrowRight" ? 1 : -1) + n) % n;
    const value = tabs[next][0];
    setTab(value);
    document.getElementById(`media-tab-${value}`)?.focus();
  };

  return (
    <>
      <nav aria-label="Breadcrumb" className="mb-3 text-[13px] text-fg-muted">
        <ol className="flex items-center gap-1.5">
          <li>
            <Link
              to={`/media/${kind}`}
              className="inline-flex min-h-6 items-center gap-1.5 rounded-md hover:text-fg focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              {meta.label}
            </Link>
          </li>
          <li aria-hidden="true" className="text-fg-faint">
            /
          </li>
          <li className="truncate text-fg" aria-current="page">
            {provider.display_name}
          </li>
        </ol>
      </nav>

      <header className="mb-5 flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <div className="flex min-w-0 items-center gap-3">
          <ProviderLogo icon={provider.icon} name={provider.display_name} size={40} />
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-[22px] font-medium leading-tight tracking-[-0.02em] text-fg">{provider.display_name}</h1>
              {!provider.drivable && <Badge tone="neutral">Coming soon</Badge>}
              {isNoAuth && <Badge tone="neutral">No credentials</Badge>}
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-fg-muted">
              <span className="break-all font-mono text-[12.5px]">{provider.id}</span>
              <Dot />
              <CapabilityChips provider={provider} current={metaKind} />
            </div>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {provider.api_key_url && (
            <a
              href={provider.api_key_url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-9 items-center justify-center gap-1.5 rounded-lg border border-line-strong bg-surface px-3 py-1.5 text-[13px] font-medium text-fg transition-colors hover:bg-hover focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              Get API key
              <ExternalLink className="h-4 w-4 text-fg-faint" aria-hidden="true" />
              <span className="sr-only">(opens in a new tab)</span>
            </a>
          )}
          {provider.drivable && (
            <Button onClick={() => setAddOpen(true)}>
              <Plug aria-hidden="true" />
              {connectLabel}
            </Button>
          )}
        </div>
      </header>

      <div
        className="mb-5 flex gap-1 overflow-x-auto border-b border-line"
        role="tablist"
        aria-label={`${provider.display_name} sections`}
        onKeyDown={onTabKeyDown}
      >
        {tabs.map(([value, label, count]) => {
          const on = tab === value;
          return (
            <button
              key={value}
              id={`media-tab-${value}`}
              type="button"
              role="tab"
              aria-selected={on}
              aria-controls="media-tab-panel"
              tabIndex={on ? 0 : -1}
              onClick={() => setTab(value)}
              className={cn(
                "relative -mb-px inline-flex shrink-0 items-center gap-1.5 px-3 py-2.5 text-[13px] font-medium transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                on ? "text-fg" : "text-fg-muted hover:text-fg",
              )}
            >
              {label}
              {count != null && <span className="rounded-md bg-subtle px-1.5 text-[11.5px] tabular-nums text-fg-muted">{count}</span>}
              {on && <span aria-hidden="true" className="absolute inset-x-2 bottom-0 h-0.5 rounded-full bg-accent-500" />}
            </button>
          );
        })}
      </div>

      <div id="media-tab-panel" role="tabpanel" aria-labelledby={`media-tab-${tab}`}>
      {tab === "accounts" && (
        <AccountsPanel
          provider={provider}
          accounts={myAccounts}
          loading={accounts.isLoading}
          connectLabel={connectLabel}
          onConnect={() => setAddOpen(true)}
          onToggle={(a) => toggleAccount.mutate({ accId: a.id, disabled: !a.disabled })}
          onRemove={removeOne}
        />
      )}
      {tab === "models" && showModels && <ModelsPanel provider={provider} models={modelList} loading={models.isLoading} label={meta.label} />}
      {tab === "playground" &&
        (canPlay ? (
          <Playground provider={provider} initial={metaKind} models={modelList} />
        ) : (
          <EmptyState
            variant="card"
            titleAs="h2"
            title={provider.drivable ? "Connect an account to use the playground" : "The playground isn't available yet"}
            hint={
              provider.drivable
                ? `Test requests run through one of your ${provider.display_name} accounts.`
                : `Routing to ${provider.display_name} isn't supported yet.`
            }
            action={
              provider.drivable && (
                <Button variant="secondary" onClick={() => setAddOpen(true)}>
                  <Plug aria-hidden="true" />
                  {connectLabel}
                </Button>
              )
            }
          />
        ))}
      </div>

      {provider.drivable && <AddAccountDialog provider={provider} open={addOpen} onClose={() => setAddOpen(false)} />}
    </>
  );
}

// CapabilityChips lists the media capabilities this provider serves; the one
// this page is opened for gets the section tint.
function CapabilityChips({ provider, current }: { provider: Provider; current: Capability }) {
  const caps = CAPABILITIES.filter((c) => c === current || provider.service_kinds.includes(c));
  return (
    <ul className="flex flex-wrap items-center gap-1" aria-label="Capabilities">
      {caps.map((c) => {
        const Icon = kindMeta[c].icon;
        const on = c === current;
        return (
          <li key={c}>
            <Badge tone={on ? "secondary" : "neutral"}>
              <Icon className={cn("h-3 w-3", on ? "text-brand-ink" : "text-fg-faint")} aria-hidden="true" />
              {kindMeta[c].short}
              {on && <span className="sr-only"> (this page)</span>}
            </Badge>
          </li>
        );
      })}
    </ul>
  );
}

function Dot() {
  return (
    <span aria-hidden="true" className="text-fg-faint">
      ·
    </span>
  );
}

// ── Form primitives ─────────────────────────────────────────────────────────

// FormField labels its single child control (id + aria-describedby are
// attached automatically) and marks required/optional fields in text.
function FormField({
  label,
  optional,
  required,
  hint,
  children,
}: {
  label: string;
  optional?: boolean;
  required?: boolean;
  hint?: ReactNode;
  children: ReactElement<Record<string, unknown>>;
}) {
  const id = useId();
  const hintId = `${id}-hint`;
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="flex items-baseline justify-between text-[12.5px] font-medium text-fg">
        {label}
        {optional && <span className="text-[12px] font-normal text-fg-faint">Optional</span>}
        {required && <span className="text-[12px] font-normal text-fg-faint">Required</span>}
      </label>
      {cloneElement(children, {
        id,
        ...(hint ? { "aria-describedby": hintId } : {}),
        ...(required ? { "aria-required": true } : {}),
      })}
      {hint && (
        <p id={hintId} className="text-[12px] leading-5 text-fg-muted">
          {hint}
        </p>
      )}
    </div>
  );
}

const textareaClass =
  "w-full rounded-lg border border-input bg-surface px-3 py-2 text-[13px] leading-5 text-fg placeholder:text-fg-faint transition-colors hover:border-fg-faint focus:border-ring focus:outline-none focus-visible:ring-2 focus-visible:ring-ring";

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

// ── Add account ─────────────────────────────────────────────────────────────

const EMPTY_FORM = {
  label: "",
  apiKey: "",
  baseURL: "",
  region: "",
  accountID: "",
  azureEndpoint: "",
  azureDeployment: "",
  azureAPIVersion: "2024-10-01-preview",
  azureOrganization: "",
};
type AccountForm = typeof EMPTY_FORM;

// AddAccountDialog stays mounted while closed so a half-filled form survives
// closing and reopening; it resets only after a successful connect.
function AddAccountDialog({ provider, open, onClose }: { provider: Provider; open: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [form, setForm] = useState<AccountForm>(EMPTY_FORM);
  const [error, setError] = useState("");
  const set = (key: keyof AccountForm) => (e: ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setForm((f) => ({ ...f, [key]: e.target.value }));

  const create = useMutation({
    mutationFn: () => api.createAccount({
      provider: provider.id,
      label: form.label,
      api_key: form.apiKey || undefined,
      base_url: form.baseURL || undefined,
      region: provider.regions?.length ? form.region || provider.default_region : undefined,
      account_id: form.accountID || undefined,
      azure_endpoint: form.azureEndpoint || undefined,
      azure_deployment: form.azureDeployment || undefined,
      azure_api_version: form.azureAPIVersion || undefined,
      azure_organization: form.azureOrganization || undefined,
    }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["accounts"] });
      // Region is intentionally kept, matching the previous inline form.
      setForm((f) => ({ ...EMPTY_FORM, region: f.region }));
      setError("");
      toast.success("Account connected", "Upstream credentials saved and encrypted. The account is ready for routing.");
      onClose();
    },
    onError: (e: Error) => {
      setError(e.message);
      toast.error("Account connection failed", e.message);
    },
  });

  const hasRegions = (provider.regions?.length ?? 0) > 0;
  const isNoAuth = provider.auth_kind === "none" || provider.auth_modes.includes("none");
  const isAzure = provider.id === "azure";
  const isCloudflare = provider.id === "cloudflare-ai";
  const requiresBaseURL = provider.id === "custom-openai" || provider.id === "custom-anthropic";
  const canSubmit =
    (isNoAuth || !!form.apiKey.trim()) &&
    (!isCloudflare || !!form.accountID.trim()) &&
    (!isAzure || (!!form.azureEndpoint.trim() && !!form.azureDeployment.trim())) &&
    (!requiresBaseURL || !!form.baseURL.trim());

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={isNoAuth ? `Connect ${provider.display_name}` : `Add ${provider.display_name} account`}
      subtitle={isNoAuth ? "No credentials needed." : "The key is encrypted and never shown again."}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (canSubmit) create.mutate();
        }}
      >
        <div className="space-y-3.5 px-5 py-4">
          {!isNoAuth && (
            <FormField
              label="API key"
              required
              hint={provider.api_key_url ? (
                <>
                  Create one at{" "}
                  <a href={provider.api_key_url} target="_blank" rel="noopener noreferrer" className="rounded-sm font-medium text-link hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                    {hostOf(provider.api_key_url)}
                    <span className="sr-only"> (opens in a new tab)</span>
                  </a>
                  .
                </>
              ) : undefined}
            >
              <Input value={form.apiKey} onChange={set("apiKey")} placeholder="sk-..." type="password" autoComplete="off" className="font-mono" />
            </FormField>
          )}
          <FormField label="Label" optional hint="Shown in routing and usage.">
            <Input value={form.label} onChange={set("label")} placeholder="my-key" />
          </FormField>
          {isCloudflare && (
            <FormField label="Account ID" required>
              <Input value={form.accountID} onChange={set("accountID")} placeholder="abc123def456..." className="font-mono" />
            </FormField>
          )}
          {isAzure ? (
            <div className="space-y-3.5 rounded-xl border border-line bg-subtle p-3.5">
              <FormField label="Azure endpoint" required>
                <Input value={form.azureEndpoint} onChange={set("azureEndpoint")} placeholder="https://resource.openai.azure.com" className="font-mono" />
              </FormField>
              <div className="grid gap-3.5 sm:grid-cols-2">
                <FormField label="Deployment" required>
                  <Input value={form.azureDeployment} onChange={set("azureDeployment")} placeholder="gpt-4o" className="font-mono" />
                </FormField>
                <FormField label="API version" optional>
                  <Input value={form.azureAPIVersion} onChange={set("azureAPIVersion")} placeholder="2024-10-01-preview" className="font-mono" />
                </FormField>
              </div>
              <FormField label="Organization" optional>
                <Input value={form.azureOrganization} onChange={set("azureOrganization")} placeholder="org_..." className="font-mono" />
              </FormField>
            </div>
          ) : hasRegions ? (
            <FormField label="Region">
              <Select value={form.region || provider.default_region || ""} onChange={set("region")}>
                {(provider.regions ?? []).map((r) => (
                  <option key={r.id} value={r.id}>{r.label}</option>
                ))}
              </Select>
            </FormField>
          ) : (
            <FormField
              label="Base URL"
              optional={!requiresBaseURL}
              required={requiresBaseURL}
              hint={requiresBaseURL ? undefined : "Only for custom or self-hosted endpoints."}
            >
              <Input value={form.baseURL} onChange={set("baseURL")} placeholder="https://…" className="font-mono" />
            </FormField>
          )}
          {error && <ErrorBanner message={error} />}
        </div>
        <ModalFooter>
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={create.isPending || !canSubmit}>
            {create.isPending && <Loader2 className="animate-spin" aria-hidden="true" />}
            {create.isPending ? "Adding…" : isNoAuth ? "Connect" : "Add account"}
          </Button>
        </ModalFooter>
      </form>
    </Modal>
  );
}

// ── Accounts ────────────────────────────────────────────────────────────────

function AccountsPanel({
  provider,
  accounts,
  loading,
  connectLabel,
  onConnect,
  onToggle,
  onRemove,
}: {
  provider: Provider;
  accounts: Account[];
  loading: boolean;
  connectLabel: string;
  onConnect: () => void;
  onToggle: (a: Account) => void;
  onRemove: (a: Account) => void;
}) {
  if (loading) return <Skeleton className="h-48 w-full rounded-2xl" />;

  if (accounts.length === 0) {
    return (
      <EmptyState
        variant="card"
        titleAs="h2"
        title={`No ${provider.display_name} accounts yet`}
        hint={provider.drivable ? "Add an account to start routing requests here." : "Routing to this provider isn't available yet, so accounts can't be added."}
        action={
          provider.drivable && (
            <Button variant="secondary" onClick={onConnect}>
              <Plug aria-hidden="true" />
              {connectLabel}
            </Button>
          )
        }
      />
    );
  }

  const active = accounts.filter((a) => !a.disabled && !a.needs_reconnect).length;
  const paused = accounts.filter((a) => a.disabled).length;
  const reconnect = accounts.filter((a) => a.needs_reconnect).length;

  return (
    <div className="space-y-6">
      <KpiGrid cols={3} label={`${provider.display_name} account status`}>
        <Kpi label="Active" value={active} hint={`of ${accounts.length}`} tone={active > 0 ? "ok" : undefined} />
        <Kpi label="Paused" value={paused} />
        <Kpi label="Reconnect needed" value={reconnect} tone={reconnect > 0 ? "warn" : undefined} />
      </KpiGrid>
      <section
        aria-labelledby="media-accounts-heading"
        className="overflow-hidden rounded-2xl border border-line bg-surface shadow-paper"
      >
        <div className="border-b border-line px-4 py-3">
          <SectionTitle id="media-accounts-heading" icon={ICONS.account} title="Accounts" />
        </div>
        <ul className="divide-y divide-line" aria-label={`${provider.display_name} accounts`}>
          {accounts.map((a) => {
            const name = a.label || a.provider;
            return (
              <li key={a.id} className={cn("flex items-center gap-3 px-4 py-2.5 transition-colors hover:bg-hover/60", a.disabled && "bg-subtle/60")}>
                <span
                  className={cn("h-2 w-2 shrink-0 rounded-full", a.needs_reconnect ? "bg-warn" : a.disabled ? "bg-fg-faint" : "bg-ok")}
                  aria-hidden="true"
                />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[13px] font-medium text-fg">{name}</p>
                  <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[12px] text-fg-muted">
                    <span>{a.auth_kind === "oauth" ? "Signed in" : a.auth_kind === "none" ? "No credentials" : "API key"}</span>
                    {a.disabled && <Badge tone="neutral">Paused · no traffic</Badge>}
                    {a.needs_reconnect && <Badge tone="warning">Reconnect needed</Badge>}
                    {!a.disabled && !a.needs_reconnect && <span className="sr-only">Active</span>}
                  </div>
                </div>
                <Toggle checked={!a.disabled} onChange={() => onToggle(a)} label={`Route traffic to ${name}`} />
                <DropdownMenu>
                  <DropdownMenuTrigger
                    aria-label={`Actions for ${name}`}
                    className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-fg-muted transition-colors hover:bg-hover hover:text-fg focus:outline-none focus-visible:ring-2 focus-visible:ring-ring md:h-8 md:w-8"
                  >
                    <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem tone="danger" onSelect={() => onRemove(a)}>
                      <Trash2 aria-hidden="true" />
                      Remove account
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </li>
            );
          })}
        </ul>
      </section>
    </div>
  );
}

// ── Models ──────────────────────────────────────────────────────────────────

const MODELS_PER_PAGE = 12;

function ModelsPanel({ provider, models, loading, label }: { provider: Provider; models: ProviderModel[]; loading: boolean; label: string }) {
  const [modelSearchQuery, setModelSearchQuery] = useState("");

  const filteredModels = useMemo(() => {
    if (!modelSearchQuery.trim()) return models;
    const lowerQ = modelSearchQuery.toLowerCase();
    return models.filter((m) =>
      m.id.toLowerCase().includes(lowerQ) ||
      (m.name && m.name.toLowerCase().includes(lowerQ)),
    );
  }, [models, modelSearchQuery]);

  const { page, pages, paged, setPage, total } = useClientPagination(filteredModels, MODELS_PER_PAGE);
  useEffect(() => setPage(1), [modelSearchQuery, setPage]);

  if (loading) return <Skeleton className="h-72 w-full rounded-2xl" />;

  if (models.length === 0) {
    return (
      <EmptyState
        variant="card"
        titleAs="h2"
        title="No models listed"
        hint={`${provider.display_name} has no ${label.toLowerCase()} model catalog. You can still route by model id.`}
      />
    );
  }

  return (
    <section
      aria-labelledby="media-models-heading"
      className="overflow-hidden rounded-2xl border border-line bg-surface shadow-paper"
    >
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-line px-4 py-3">
        <SectionTitle
          id="media-models-heading"
          icon={ICONS.model}
          title="Models"
          subtitle={
            <span className="tabular-nums" role="status">
              {filteredModels.length === models.length ? `${models.length} models` : `${filteredModels.length} of ${models.length} shown`}
            </span>
          }
        />
        <div className="relative w-full sm:ml-auto sm:w-72">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-fg-faint" aria-hidden="true" />
          <input
            type="search"
            aria-label={`Filter ${provider.display_name} models`}
            placeholder="Filter models"
            value={modelSearchQuery}
            onChange={(event) => setModelSearchQuery(event.target.value)}
            className="h-8 w-full rounded-lg border border-input bg-surface pl-8 pr-3 text-[13px] text-fg placeholder:text-fg-faint hover:border-fg-faint focus:border-ring focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
        </div>
      </div>
      {filteredModels.length === 0 ? (
        <p className="px-6 py-10 text-center text-[13px] text-fg-muted">No models match “{modelSearchQuery}”.</p>
      ) : (
        <>
          <ul className="divide-y divide-line md:hidden" aria-label={`${provider.display_name} models`}>
            {paged.map((m) => {
              const route = `${provider.id}/${m.id}`;
              return (
                <li key={m.id} className="px-4 py-2.5 text-[13px]">
                  <ModelName model={m} />
                  <div className="flex min-w-0 items-center gap-2 text-[12px] text-fg-muted">
                    {m.kind && (
                      <>
                        <span className="shrink-0">{m.kind}</span>
                        <span aria-hidden="true" className="text-fg-faint">
                          ·
                        </span>
                      </>
                    )}
                    <span className="min-w-0">
                      <RouteCopy route={route} />
                    </span>
                  </div>
                </li>
              );
            })}
          </ul>
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full min-w-[560px] text-[13px]">
              <caption className="sr-only">{provider.display_name} models</caption>
              <thead>
                <tr className="border-b border-line bg-subtle text-left text-[12px] text-fg-faint">
                  <th scope="col" className="px-4 py-2 font-medium">Model</th>
                  <th scope="col" className="px-4 py-2 font-medium">Kind</th>
                  <th scope="col" className="px-4 py-2 font-medium">Route as</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {paged.map((m) => (
                  <ModelRow key={m.id} model={m} route={`${provider.id}/${m.id}`} />
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      <TablePagination page={page} pages={pages} total={total} onPage={setPage} />
    </section>
  );
}

function ModelName({ model: m }: { model: ProviderModel }) {
  return (
    <>
      <p className="truncate font-medium text-fg" title={m.name || m.id}>{m.name || m.id}</p>
      {m.name && m.name !== m.id && <p className="truncate font-mono text-[11.5px] text-fg-muted">{m.id}</p>}
    </>
  );
}

// RouteCopy copies the routable model id. The copy icon fades in on hover only
// on devices that can hover; touch screens always show it.
function RouteCopy({ route }: { route: string }) {
  const toast = useToast();
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(route);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1300);
      toast.success("Model name copied", route);
    } catch {
      toast.error("Couldn't copy", "Your browser blocked clipboard access.");
    }
  };
  return (
    <button
      type="button"
      onClick={copy}
      aria-label={`Copy ${route}`}
      title="Copy model name"
      className="group inline-flex min-h-9 max-w-full items-center gap-1.5 rounded-md font-mono text-[12px] text-fg-muted hover:text-fg focus:outline-none focus-visible:ring-2 focus-visible:ring-ring md:min-h-6"
    >
      <span className="truncate">{route}</span>
      {copied ? (
        <Check className="h-3.5 w-3.5 shrink-0 text-ok" aria-hidden="true" />
      ) : (
        <Copy
          className="h-3.5 w-3.5 shrink-0 transition-opacity group-focus-visible:opacity-100 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100"
          aria-hidden="true"
        />
      )}
    </button>
  );
}

function ModelRow({ model: m, route }: { model: ProviderModel; route: string }) {
  return (
    <tr className="transition-colors hover:bg-hover/60">
      <td className="max-w-[340px] px-4 py-2">
        <ModelName model={m} />
      </td>
      <td className="px-4 py-2 text-[12.5px] text-fg-muted">{m.kind || "n/a"}</td>
      <td className="max-w-[320px] px-4 py-2">
        <RouteCopy route={route} />
      </td>
    </tr>
  );
}

// ── Playground ──────────────────────────────────────────────────────────────

type ModelOption = { id: string; kind?: string };

function Playground({ provider, initial, models }: { provider: Provider; initial: Capability; models: ModelOption[] }) {
  // Offer every media capability this provider serves; the page's own kind
  // is always included and selected first.
  const options = useMemo(
    () => CAPABILITIES.filter((c) => c === initial || provider.service_kinds.includes(c)),
    [initial, provider.service_kinds],
  );
  const [cap, setCap] = useState<Capability>(initial);
  useEffect(() => setCap(initial), [initial]);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        {options.length > 1 ? (
          <Segmented
            aria-label="Capability to try"
            value={cap}
            onChange={setCap}
            options={options.map((c) => ({ value: c, label: kindMeta[c].short }))}
          />
        ) : (
          <span />
        )}
        <p className="text-[12.5px] text-fg-muted">Requests count toward usage.</p>
      </div>
      {cap === "embedding" && <EmbeddingPlayground key={cap} provider={provider} models={models} />}
      {cap === "image" && <ImagePlayground key={cap} provider={provider} models={models} />}
      {cap === "tts" && <TtsPlayground key={cap} provider={provider} models={models} />}
      {cap === "stt" && <SttPlayground key={cap} provider={provider} models={models} />}
      {cap === "search" && <SearchPlayground key={cap} provider={provider} />}
      {cap === "fetch" && <FetchPlayground key={cap} provider={provider} />}
      {cap === "system_one" && <SystemOnePlayground key={cap} provider={provider} models={models} />}
    </div>
  );
}

// useRunner holds the request lifecycle shared by every capability: loading,
// error, result and how long the request took.
type RunState<T> = { loading: boolean; error: string; result: T | null; ms: number | null };

function useRunner<T>() {
  const [state, setState] = useState<RunState<T>>({ loading: false, error: "", result: null, ms: null });
  const run = async (fn: () => Promise<T | null>) => {
    setState({ loading: true, error: "", result: null, ms: null });
    const started = performance.now();
    try {
      const result = await fn();
      setState({ loading: false, error: "", result, ms: performance.now() - started });
    } catch (e) {
      setState({ loading: false, error: (e as Error).message, result: null, ms: performance.now() - started });
    }
  };
  return [state, run] as const;
}

function fmtMs(ms: number): string {
  return ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(2)} s`;
}

function PlaygroundLayout({
  title,
  form,
  action,
  state,
  idleHint,
  icon: Icon,
  children,
}: {
  title: string;
  form: ReactNode;
  action: ReactNode;
  state: RunState<unknown>;
  idleHint: string;
  icon: typeof Image;
  children: ReactNode;
}) {
  const done = state.ms !== null;
  const baseId = useId();
  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
      <section aria-labelledby={`${baseId}-request`} className="flex flex-col overflow-hidden rounded-2xl border border-line bg-surface shadow-paper">
        <div className="border-b border-line px-4 py-3">
          <SectionTitle id={`${baseId}-request`} icon={Icon} title={title} />
        </div>
        <div className="flex-1 space-y-3.5 px-4 py-4">{form}</div>
        <div className="flex flex-wrap items-center gap-2 border-t border-line bg-subtle px-4 py-3 [&>button:first-child]:flex-1 sm:[&>button:first-child]:flex-none">{action}</div>
      </section>

      <section
        aria-labelledby={`${baseId}-response`}
        aria-busy={state.loading || undefined}
        className="flex min-h-[280px] flex-col overflow-hidden rounded-2xl border border-line bg-surface shadow-paper"
      >
        <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-3">
          <SectionTitle id={`${baseId}-response`} icon={Inbox} title="Response" />
          <div className="flex items-center gap-2 text-[12px] text-fg-muted" role="status">
            {state.loading && (
              <span className="inline-flex items-center gap-1.5">
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                Waiting for the provider
              </span>
            )}
            {done && (state.error ? <Badge tone="danger">Failed</Badge> : <Badge tone="success">Success</Badge>)}
            {done && (
              <span className="inline-flex items-center gap-1 tabular-nums">
                <Clock3 className="h-3.5 w-3.5 text-fg-faint" aria-hidden="true" />
                <span className="sr-only">in</span>
                {fmtMs(state.ms!)}
              </span>
            )}
          </div>
        </div>
        <div className="flex flex-1 flex-col p-4">
          {state.error ? (
            <ErrorBanner message={state.error} />
          ) : state.loading ? (
            <div className="space-y-2">
              <Skeleton className="h-4 w-1/2" />
              <Skeleton className="h-4 w-3/4" />
              <Skeleton className="h-4 w-2/3" />
            </div>
          ) : done ? (
            children
          ) : (
            <div className="flex flex-1 flex-col items-center justify-center gap-2 py-8 text-center">
              <Glyph icon={Icon} />
              <p className="max-w-xs text-[12.5px] text-fg-muted">{idleHint}</p>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}

function RunButton({ onClick, disabled, loading, idle, busy }: { onClick: () => void; disabled: boolean; loading: boolean; idle: string; busy: string }) {
  return (
    <Button onClick={onClick} disabled={disabled}>
      {loading ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Play aria-hidden="true" />}
      {loading ? busy : idle}
    </Button>
  );
}

function JsonBlock({ value, limit, title = "Response" }: { value: unknown; limit?: number; title?: string }) {
  const text = JSON.stringify(value, null, 2);
  const shown = limit && text.length > limit ? `${text.slice(0, limit)}\n…` : text;
  return (
    <CodeBlock
      code={shown}
      language="json"
      title={title}
      aria-label={`${title} JSON`}
      copyToast="Response copied"
      copyValue={text}
      className="flex-1"
      bodyClassName="max-h-[420px]"
    />
  );
}

function ModelField({ models, value, onChange, placeholder = "model id" }: { models: ModelOption[]; value: string; onChange: (v: string) => void; placeholder?: string }) {
  return (
    <FormField label="Model">
      {models.length > 1 ? (
        <Select value={value} onChange={(e) => onChange(e.target.value)} className="font-mono">
          {models.map((m) => <option key={m.id} value={m.id}>{m.id}</option>)}
        </Select>
      ) : (
        <Input value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} className="font-mono" />
      )}
    </FormField>
  );
}

function CopyButton({ text, label }: { text: string; label: string }) {
  const toast = useToast();
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
      toast.success("Copied", label);
    } catch {
      toast.error("Couldn't copy", "Your browser blocked clipboard access.");
    }
  };
  return (
    <Button variant="ghost" onClick={copy} aria-label={label} title={label} className="min-w-9 px-2">
      {copied ? <Check className="text-ok" aria-hidden="true" /> : <Copy aria-hidden="true" />}
    </Button>
  );
}

// ── Embeddings

function EmbeddingPlayground({ provider, models }: { provider: Provider; models: ModelOption[] }) {
  const [model, setModel] = useState(models[0]?.id ?? "");
  const [input, setInput] = useState("Hello world");
  const [state, run] = useRunner<unknown>();

  const submit = () =>
    run(async () => {
      const resp = await fetch("/v1/embeddings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model: `${provider.id}/${model}`, input }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error?.message || JSON.stringify(data));
      return data;
    });

  const curlSnippet = `curl -X POST http://localhost:20180/v1/embeddings \\
  -H "Content-Type: application/json" \\
  -d '{"model":"${provider.id}/${model}","input":"${input}"}'`;

  const vectors = (state.result as { data?: { embedding?: unknown[] }[] } | null)?.data;
  const dims = Array.isArray(vectors?.[0]?.embedding) ? vectors![0].embedding!.length : null;

  return (
    <PlaygroundLayout
      title="Embeddings"
      icon={Boxes}
      idleHint="Run a request to see the returned vectors."
      state={state}
      form={
        <>
          <ModelField models={models} value={model} onChange={setModel} />
          <FormField label="Input text">
            <textarea value={input} onChange={(e) => setInput(e.target.value)} placeholder="Text to embed" rows={4} className={textareaClass} />
          </FormField>
        </>
      }
      action={
        <>
          <RunButton onClick={submit} disabled={state.loading || !model} loading={state.loading} idle="Run" busy="Running…" />
          <CopyButton text={curlSnippet} label="Copy as cURL" />
        </>
      }
    >
      <div className="flex flex-1 flex-col gap-3">
        {dims !== null && (
          <p className="text-[12.5px] text-fg-muted">
            <span className="tabular-nums text-fg">{vectors!.length}</span> vector{vectors!.length === 1 ? "" : "s"} ·{" "}
            <span className="tabular-nums text-fg">{dims.toLocaleString()}</span> dimensions
          </p>
        )}
        <JsonBlock value={state.result} limit={2000} />
      </div>
    </PlaygroundLayout>
  );
}

// ── Image

function ImagePlayground({ provider, models }: { provider: Provider; models: ModelOption[] }) {
  const [model, setModel] = useState(models[0]?.id ?? "");
  const [prompt, setPrompt] = useState("A cute cat wearing a hat");
  const [size, setSize] = useState("1024x1024");
  const [state, run] = useRunner<string>();

  const submit = () =>
    run(async () => {
      const resp = await fetch("/v1/images/generations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model: `${provider.id}/${model}`, prompt, size }),
      });
      const contentType = resp.headers.get("content-type") || "";
      if (contentType.includes("image")) {
        const blob = await resp.blob();
        return URL.createObjectURL(blob);
      }
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error?.message || JSON.stringify(data));
      if (data.data?.[0]?.b64_json) return `data:image/png;base64,${data.data[0].b64_json}`;
      if (data.data?.[0]?.url) return data.data[0].url as string;
      return null;
    });

  return (
    <PlaygroundLayout
      title="Image generation"
      icon={Image}
      idleHint="Generated images appear here."
      state={state}
      form={
        <>
          <div className="grid gap-3.5 sm:grid-cols-2">
            <ModelField models={models} value={model} onChange={setModel} />
            <FormField label="Size">
              <Select value={size} onChange={(e) => setSize(e.target.value)} className="tabular-nums">
                <option value="256x256">256×256</option>
                <option value="512x512">512×512</option>
                <option value="1024x1024">1024×1024</option>
                <option value="1792x1024">1792×1024</option>
                <option value="1024x1792">1024×1792</option>
              </Select>
            </FormField>
          </div>
          <FormField label="Prompt">
            <textarea value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder="Describe the image" rows={4} className={textareaClass} />
          </FormField>
        </>
      }
      action={<RunButton onClick={submit} disabled={state.loading || !model} loading={state.loading} idle="Generate" busy="Generating…" />}
    >
      {state.result ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3">
          <img src={state.result} alt="Generated image" className="max-h-[420px] max-w-full rounded-lg border border-line object-contain" />
          <a href={state.result} download="image.png" className="inline-flex min-h-6 items-center gap-1.5 rounded-md text-[12.5px] font-medium text-link hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            Download image
          </a>
        </div>
      ) : (
        <p className="text-[12.5px] text-fg-muted">The response didn't include an image.</p>
      )}
    </PlaygroundLayout>
  );
}

// ── Text-to-speech

function TtsPlayground({ provider, models }: { provider: Provider; models: ModelOption[] }) {
  const [model, setModel] = useState(models[0]?.id ?? "");
  const [text, setText] = useState("Hello, this is a test of text to speech.");
  const [voice, setVoice] = useState("");
  const [state, run] = useRunner<string>();

  const submit = () =>
    run(async () => {
      const body: Record<string, string> = { model: `${provider.id}/${model || provider.id}`, input: text };
      if (voice) body.voice = voice;
      const resp = await fetch("/v1/audio/speech", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!resp.ok) {
        const data = await resp.json().catch(() => ({}));
        throw new Error(data.error?.message || `HTTP ${resp.status}`);
      }
      const blob = await resp.blob();
      return URL.createObjectURL(blob);
    });

  return (
    <PlaygroundLayout
      title="Text-to-speech"
      icon={AudioLines}
      idleHint="Synthesized audio plays here."
      state={state}
      form={
        <>
          <div className="grid gap-3.5 sm:grid-cols-2">
            <FormField label="Model">
              <Input value={model} onChange={(e) => setModel(e.target.value)} placeholder={provider.id} className="font-mono" />
            </FormField>
            <FormField label="Voice" optional>
              <Input value={voice} onChange={(e) => setVoice(e.target.value)} placeholder="e.g. alloy" />
            </FormField>
          </div>
          <FormField label="Text">
            <textarea value={text} onChange={(e) => setText(e.target.value)} rows={4} className={textareaClass} />
          </FormField>
        </>
      }
      action={<RunButton onClick={submit} disabled={state.loading || !text} loading={state.loading} idle="Speak" busy="Synthesizing…" />}
    >
      {state.result && (
        <div className="flex flex-1 flex-col justify-center gap-3">
          <audio controls src={state.result} className="w-full" aria-label="Synthesized speech" />
          <a href={state.result} download="speech.mp3" className="inline-flex min-h-6 items-center gap-1.5 self-start rounded-md text-[12.5px] font-medium text-link hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            Download audio
          </a>
        </div>
      )}
    </PlaygroundLayout>
  );
}

// ── Speech-to-text

function SttPlayground({ provider, models }: { provider: Provider; models: ModelOption[] }) {
  const [model, setModel] = useState(models[0]?.id ?? "");
  const [file, setFile] = useState<File | null>(null);
  const [state, run] = useRunner<unknown>();

  const submit = () => {
    if (!file) return;
    run(async () => {
      const form = new FormData();
      form.append("file", file);
      form.append("model", `${provider.id}/${model || provider.id}`);
      const resp = await fetch("/v1/audio/transcriptions", { method: "POST", body: form });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error?.message || JSON.stringify(data));
      return data;
    });
  };

  const transcript = (state.result as { text?: unknown } | null)?.text;

  return (
    <PlaygroundLayout
      title="Speech-to-text"
      icon={Mic}
      idleHint="The transcript appears here."
      state={state}
      form={
        <>
          <FormField label="Model">
            <Input value={model} onChange={(e) => setModel(e.target.value)} placeholder={provider.id} className="font-mono" />
          </FormField>
          <div className="space-y-1.5">
            <span id="stt-file-label" className="flex items-baseline justify-between text-[12.5px] font-medium text-fg">
              Audio file
              <span className="text-[12px] font-normal text-fg-faint">Required</span>
            </span>
            <label className="flex h-9 cursor-pointer items-center gap-2 rounded-lg border border-dashed border-input bg-surface px-3 text-[13px] transition-colors hover:bg-hover focus-within:border-ring focus-within:ring-2 focus-within:ring-ring">
              <FileAudio className="h-4 w-4 shrink-0 text-fg-faint" aria-hidden="true" />
              <span className={cn("min-w-0 flex-1 truncate", file ? "text-fg" : "text-fg-muted")} aria-hidden="true">
                {file ? file.name : "Choose an audio file"}
              </span>
              {file && (
                <span className="shrink-0 text-[12px] tabular-nums text-fg-muted" aria-hidden="true">
                  {(file.size / 1024).toFixed(0)} KB
                </span>
              )}
              <input
                type="file"
                accept="audio/*"
                aria-labelledby="stt-file-label"
                aria-describedby="stt-file-hint"
                aria-required="true"
                onChange={(e) => setFile(e.target.files?.[0] ?? null)}
                className="sr-only"
              />
            </label>
            <p id="stt-file-hint" className="text-[12px] leading-5 text-fg-muted">
              mp3, wav, m4a, webm or any format the provider accepts.
            </p>
          </div>
        </>
      }
      action={<RunButton onClick={submit} disabled={state.loading || !file} loading={state.loading} idle="Transcribe" busy="Transcribing…" />}
    >
      <div className="flex flex-1 flex-col gap-3">
        {typeof transcript === "string" && (
          <div>
            <p className="mb-1.5 text-[12px] font-medium text-fg-muted">Transcript</p>
            <p className="whitespace-pre-wrap rounded-lg border border-line bg-surface p-3 text-[13px] leading-6 text-fg">{transcript || "n/a"}</p>
          </div>
        )}
        <div className="flex flex-1 flex-col">
          <JsonBlock value={state.result} title={typeof transcript === "string" ? "Raw response" : "Response"} />
        </div>
      </div>
    </PlaygroundLayout>
  );
}

// ── Web search

function SearchPlayground({ provider }: { provider: Provider }) {
  const [query, setQuery] = useState("What is the weather today?");
  const [state, run] = useRunner<unknown>();

  const submit = () =>
    run(async () => {
      const resp = await fetch("/v1/search", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model: `${provider.id}/search`, query }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error?.message || JSON.stringify(data));
      return data;
    });

  return (
    <PlaygroundLayout
      title="Web search"
      icon={Search}
      idleHint="Search results appear here as JSON."
      state={state}
      form={
        <FormField label="Query">
          <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search query" />
        </FormField>
      }
      action={<RunButton onClick={submit} disabled={state.loading || !query} loading={state.loading} idle="Search" busy="Searching…" />}
    >
      <JsonBlock value={state.result} limit={3000} />
    </PlaygroundLayout>
  );
}

// ── Web fetch

function FetchPlayground({ provider }: { provider: Provider }) {
  const [url, setUrl] = useState("https://example.com");
  const [state, run] = useRunner<unknown>();

  const submit = () =>
    run(async () => {
      const resp = await fetch("/v1/web/fetch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model: `${provider.id}/fetch`, url }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error?.message || JSON.stringify(data));
      return data;
    });

  return (
    <PlaygroundLayout
      title="Web fetch"
      icon={Globe}
      idleHint="Extracted page content appears here as JSON."
      state={state}
      form={
        <FormField label="URL">
          <Input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://example.com" className="font-mono" />
        </FormField>
      }
      action={<RunButton onClick={submit} disabled={state.loading || !url} loading={state.loading} idle="Fetch" busy="Fetching…" />}
    >
      <JsonBlock value={state.result} limit={3000} />
    </PlaygroundLayout>
  );
}

// ── System One

const SAMPLE_QUESTIONS = JSON.stringify(
  {
    billing: { type: "noul", instructions: "Is this message about billing?" },
    tone: { type: "choice", instructions: "What is the tone of this message?", criteria: { angry: "Upset or hostile", calm: "Neutral or polite" } },
    urgency: { type: "score", instructions: "How urgent is this message?", criteria: ["Can wait", "Needs attention this week", "Needs attention today"] },
  },
  null,
  2,
);

// parseState sends objects and arrays as JSON and anything else as plain text.
function parseState(text: string): unknown {
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === "object" && value !== null ? value : text;
  } catch {
    return text;
  }
}

function SystemOnePlayground({ provider, models }: { provider: Provider; models: ModelOption[] }) {
  const options = models.filter((m) => m.kind === "system_one");
  const [picked, setPicked] = useState("");
  const model = picked || options[0]?.id || "";
  const [text, setText] = useState("I was charged twice this month. Please refund the extra charge.");
  const [mode, setMode] = useState<"form" | "json">("form");
  const [rows, setRows] = useState<QuestionRow[]>(() => questionsToRows(JSON.parse(SAMPLE_QUESTIONS))!);
  const [questions, setQuestions] = useState(SAMPLE_QUESTIONS);
  const [modeError, setModeError] = useState("");
  const [state, run] = useRunner<unknown>();

  const readJson = (): unknown => {
    try {
      return JSON.parse(questions);
    } catch {
      throw new Error("Questions must be valid JSON.");
    }
  };

  // Each switch carries the questions across, and stays put if that would lose any.
  const switchMode = (next: "form" | "json") => {
    if (next === mode) return;
    try {
      if (next === "json") {
        setQuestions(JSON.stringify(rowsToQuestions(rows), null, 2));
      } else {
        const parsed = questionsToRows(readJson());
        if (!parsed) throw new Error("This JSON uses options the form can't show. Keep editing it as JSON.");
        setRows(parsed);
      }
      setMode(next);
      setModeError("");
    } catch (e) {
      setModeError((e as Error).message);
    }
  };

  const submit = () =>
    run(async () => {
      const parsed = mode === "json" ? readJson() : rowsToQuestions(rows);
      const resp = await fetch("/api/playground/systemone", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model: `${provider.id}/${model}`, state: parseState(text), questions: parsed }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error?.message || JSON.stringify(data));
      return data;
    });

  return (
    <PlaygroundLayout
      title="System One"
      icon={Split}
      idleHint="Typed answers and probabilities appear here as JSON."
      state={state}
      form={
        <>
          <ModelField models={options} value={model} onChange={setPicked} />
          <FormField label="State (text or JSON)">
            <textarea value={text} onChange={(e) => setText(e.target.value)} rows={4} className={textareaClass} />
          </FormField>
          <div className="flex items-center justify-between gap-3">
            <p className="text-[12.5px] font-medium text-fg">Questions</p>
            <Segmented
              aria-label="Question editor"
              value={mode}
              onChange={switchMode}
              options={[{ value: "form", label: "Form" }, { value: "json", label: "JSON" }]}
            />
          </div>
          {modeError && <ErrorBanner message={modeError} />}
          {mode === "form" ? (
            <QuestionFields rows={rows} onChange={setRows} />
          ) : (
            <textarea aria-label="Questions JSON" value={questions} onChange={(e) => setQuestions(e.target.value)} rows={12} spellCheck={false} className={cn(textareaClass, "font-mono")} />
          )}
        </>
      }
      action={<RunButton onClick={submit} disabled={state.loading || !model || !text || (mode === "json" ? !questions : !rows.length)} loading={state.loading} idle="Run" busy="Running…" />}
    >
      <JsonBlock value={state.result} limit={4000} />
    </PlaygroundLayout>
  );
}

function QuestionFields({ rows, onChange }: { rows: QuestionRow[]; onChange: (rows: QuestionRow[]) => void }) {
  const update = (index: number, patch: Partial<QuestionRow>) => onChange(rows.map((r, i) => (i === index ? { ...r, ...patch } : r)));
  return (
    <div className="space-y-3">
      {rows.map((row, i) => (
        <fieldset key={i} className="space-y-3 rounded-xl border border-line p-3">
          <legend className="sr-only">Question {i + 1}</legend>
          <div className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-end gap-2">
            <FormField label="Name">
              <Input value={row.id} onChange={(e) => update(i, { id: e.target.value })} placeholder="billing" className="font-mono" />
            </FormField>
            <FormField label="Type">
              <Select value={row.type} onChange={(e) => update(i, { type: e.target.value as QuestionType })}>
                <option value="noul">Yes / no (noul)</option>
                <option value="choice">Choice</option>
                <option value="score">Score</option>
              </Select>
            </FormField>
            <Button variant="ghost" onClick={() => onChange(rows.filter((_, j) => j !== i))} aria-label={`Remove question ${i + 1}`} title="Remove question" className="min-w-9 px-2">
              <Trash2 aria-hidden="true" />
            </Button>
          </div>
          <FormField label="Instructions">
            <Input value={row.instructions} onChange={(e) => update(i, { instructions: e.target.value })} placeholder="What should the model decide?" />
          </FormField>
          {row.type !== "noul" && (
            <FormField label={row.type === "choice" ? "Options (one per line, name: description)" : "Levels (one per line, lowest first)"}>
              <textarea value={row.criteria} onChange={(e) => update(i, { criteria: e.target.value })} rows={3} className={textareaClass} />
            </FormField>
          )}
        </fieldset>
      ))}
      <Button variant="ghost" onClick={() => onChange([...rows, { id: `question_${rows.length + 1}`, type: "noul", instructions: "", criteria: "" }])}>
        Add question
      </Button>
    </div>
  );
}
