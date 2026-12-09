/**
 * Lightweight Foundry VTT V14 global stubs loaded before `src/` imports in tests
 * so classes inheriting from Foundry globals (`ActorDirectory`, `TypeDataModel`,
 * `ApplicationV2`, etc.) can instantiate and run cleanly under Node.
 */

class StubField {
  readonly options?: Record<string, unknown>;
  constructor(options?: Record<string, unknown>) {
    this.options = options;
  }
}

class StubSchemaField extends StubField {
  readonly fields: Record<string, unknown>;
  constructor(fields: Record<string, unknown>, options?: Record<string, unknown>) {
    super(options);
    this.fields = fields;
  }
}

class StubArrayField extends StubField {
  readonly element: unknown;
  constructor(element: unknown, options?: Record<string, unknown>) {
    super(options);
    this.element = element;
  }
}

class StubApplicationV2 {
  rendered = true;
  element = {} as HTMLElement;
  tabGroups: Record<string, string> = {};
  _onRender(_context?: Record<string, unknown>, _options?: Record<string, unknown>): Promise<void> {
    return Promise.resolve();
  }
  _onChangeForm(_formConfig?: unknown, _event?: Event): void {}
  _prepareTabs(
    group: string,
  ): Record<string, { id: string; group: string; label?: string; active: boolean }> {
    const cls = this.constructor as {
      TABS?: Record<string, { initial?: string; tabs: Array<{ id: string; label?: string }> }>;
    };
    const cfg = cls.TABS?.[group];
    if (!cfg) return {};
    this.tabGroups[group] ??= cfg.initial ?? cfg.tabs[0]?.id ?? "";
    const prepared: Record<string, { id: string; group: string; label?: string; active: boolean }> =
      {};
    for (const tab of cfg.tabs) {
      prepared[tab.id] = {
        id: tab.id,
        group,
        ...(tab.label ? { label: tab.label } : {}),
        active: this.tabGroups[group] === tab.id,
      };
    }
    return prepared;
  }
  render(_opts?: unknown): Promise<this> {
    return Promise.resolve(this);
  }
  close(): Promise<this> {
    return Promise.resolve(this);
  }
}

class StubDocumentSheetV2 extends StubApplicationV2 {
  document: unknown;
  constructor(options?: { document?: unknown }) {
    super();
    this.document = options?.document;
  }
  get actor(): unknown {
    return this.document;
  }
  get item(): unknown {
    return this.document;
  }
  get isEditable(): boolean {
    return Boolean((this.document as { isOwner?: boolean } | undefined)?.isOwner);
  }
  _processFormData(
    _event: Event | null,
    _form: HTMLFormElement,
    formData: { object: Record<string, unknown> },
  ): Record<string, unknown> {
    return formData.object;
  }
  _processSubmitData(): Promise<unknown> {
    return Promise.resolve({});
  }
}

export interface MockToken {
  id: string;
  actorId: string | null;
  actorLink: boolean;
  actor?: {
    id: string;
    uuid: string;
    name: string;
    type: string;
    system: Record<string, unknown>;
  } | null;
  update(data: Record<string, unknown>): Promise<MockToken | undefined>;
  updateSource?(data: Record<string, unknown>): void;
}

const confirmCalls: unknown[] = [];
const actorCreatePayloads: Record<string, unknown>[] = [];
const folderCreatePayloads: Record<string, unknown>[] = [];
const actorStore: Array<{
  id: string;
  uuid: string;
  name: string;
  type: string;
  prototypeToken?: { actorLink?: boolean };
  system: Record<string, unknown>;
  isOwner: boolean;
  update?: (data: Record<string, unknown>) => Promise<unknown>;
  linkClock?: (uuid: string) => Promise<void>;
  toDragData?: () => Record<string, unknown>;
}> = [];
const folderStore: Array<{
  id: string;
  name: string;
  type: "Actor" | "Item";
  folder: { id: string } | null;
  flags: Record<string, unknown>;
  toDragData?: () => Record<string, unknown>;
}> = [];
const sceneStore: Array<{
  id: string;
  tokens: { contents: MockToken[] };
}> = [];
const settingsStore = new Map<string, unknown>();
const warnMessages: string[] = [];

export const mockState = {
  warnMessages,
  confirmCalls,
  actorCreatePayloads,
  folderCreatePayloads,
  actorStore,
  folderStore,
  sceneStore,
  settingsStore,
  reset(): void {
    confirmCalls.length = 0;
    actorCreatePayloads.length = 0;
    folderCreatePayloads.length = 0;
    actorStore.length = 0;
    folderStore.length = 0;
    sceneStore.length = 0;
    settingsStore.clear();
    warnMessages.length = 0;
    const gameMock = (globalThis as Record<string, unknown>).game as
      | {
          user?: {
            id: string;
            isGM: boolean;
            isActiveGM?: boolean;
            hasPermission?: (permission: string) => boolean;
          };
          users?: { activeGM: unknown };
        }
      | undefined;
    if (gameMock?.user) {
      gameMock.user.id = "gm-1";
      gameMock.user.isGM = true;
      gameMock.user.isActiveGM = true;
      delete gameMock.user.hasPermission;
    }
    if (gameMock?.users) {
      gameMock.users.activeGM = null;
    }
  },
};

function getProperty(obj: unknown, path: string): unknown {
  if (typeof obj !== "object" || obj === null) return undefined;
  let curr: unknown = obj;
  for (const part of path.split(".")) {
    if (typeof curr !== "object" || curr === null) return undefined;
    curr = (curr as Record<string, unknown>)[part];
  }
  return curr;
}

const g = globalThis as Record<string, unknown>;

g.foundry = {
  data: {
    fields: {
      DataField: StubField,
      StringField: StubField,
      HTMLField: StubField,
      NumberField: StubField,
      BooleanField: StubField,
      DocumentUUIDField: StubField,
      ArrayField: StubArrayField,
      SchemaField: StubSchemaField,
      ObjectField: StubField,
    },
  },
  abstract: {
    TypeDataModel: class {
      static migrateData(source: Record<string, unknown>): Record<string, unknown> {
        return source;
      }
    },
  },
  utils: {
    getProperty,
    duplicate: <T>(val: T): T => structuredClone(val),
    randomID: (): string => "test0001",
  },
  applications: {
    api: {
      ApplicationV2: StubApplicationV2,
      DocumentSheetV2: StubDocumentSheetV2,
      HandlebarsApplicationMixin: <T extends new (...args: never[]) => object>(Base: T) => Base,
      DialogV2: {
        wait: async () => null,
        confirm: async (cfg: unknown) => {
          confirmCalls.push(cfg);
          return false;
        },
      },
    },
    sheets: {
      ActorSheetV2: StubDocumentSheetV2,
      ItemSheetV2: StubDocumentSheetV2,
    },
    handlebars: {
      loadTemplates: async () => [],
    },
    sidebar: {
      tabs: {
        ActorDirectory: StubApplicationV2,
        ItemDirectory: StubApplicationV2,
      },
      Sidebar: { TABS: {} },
    },
    apps: { FilePicker: class {} },
    ux: {
      TextEditor: {
        getDragEventData: () => ({}),
        enrichHTML: async (html: string, opts?: { secrets?: boolean }) =>
          opts?.secrets ? html : html.replace(/<section class="secret">[\s\S]*?<\/section>/gi, ""),
      },
    },
    instances: new Map(),
  },
  documents: {
    collections: {
      Actors: { registerSheet: () => {} },
      Items: { registerSheet: () => {} },
    },
  },
};

g.game = {
  actors: {
    contents: actorStore,
    get: (id: string) => actorStore.find((a) => a.id === id),
    filter: (fn: (a: (typeof actorStore)[number]) => boolean) => actorStore.filter(fn),
  },
  items: { contents: [], get: () => undefined, filter: () => [] },
  folders: {
    contents: folderStore,
    find: (fn: (f: (typeof folderStore)[number]) => boolean) => folderStore.find(fn),
  },
  scenes: {
    contents: sceneStore,
  },
  settings: {
    register: () => {},
    get: (ns: string, key: string) => settingsStore.get(`${ns}.${key}`),
    set: async (ns: string, key: string, val: unknown) => {
      settingsStore.set(`${ns}.${key}`, val);
      return val;
    },
  },
  user: { id: "gm-1", isGM: true, isActiveGM: true },
  users: { activeGM: null as unknown },
};

g.Actor = {
  create: async (data: Record<string, unknown>) => {
    actorCreatePayloads.push(data);
    const id = `clk${actorStore.length + 1}`;
    const created = {
      id,
      uuid: `Actor.${id}`,
      name: String(data.name ?? "Clock"),
      type: String(data.type ?? "clock"),
      system: (data.system as Record<string, unknown>) ?? {},
      isOwner: true,
    };
    actorStore.push(created);
    return created;
  },
};

g.Folder = {
  create: async (data: {
    name: string;
    type: "Actor" | "Item";
    folder?: string | null;
    flags?: Record<string, unknown>;
  }) => {
    folderCreatePayloads.push(data);
    const id = `fld${folderStore.length + 1}`;
    const created = {
      id,
      name: data.name,
      type: data.type,
      folder: data.folder ? { id: data.folder } : null,
      flags: data.flags ?? {},
    };
    folderStore.push(created);
    return created;
  },
};

g.Item = { createDocuments: async () => [], updateDocuments: async () => [], deleteDocuments: async () => [] };
g.ChatMessage = {
  getSpeaker: (opts?: { actor?: { id?: string } }) => ({ actor: opts?.actor?.id ?? null }),
  create: async (data: Record<string, unknown>) => data,
};
g.ui = {
  notifications: {
    info: () => {},
    warn: (msg: string) => {
      warnMessages.push(msg);
    },
    error: () => {},
  },
  sidebar: {},
};
g.fromUuid = async () => null;
