/**
 * Narrow TypeScript declarations for Foundry VTT V14 globals used by Disjunctus.
 * Keeps strict mode happy without resorting to `any`.
 */

declare namespace foundry {
  namespace data {
    namespace fields {
      interface DataFieldOptions<T = unknown> {
        required?: boolean;
        nullable?: boolean;
        initial?: T | null | (() => T | null);
        label?: string;
        hint?: string;
        choices?: readonly unknown[] | Record<string, string>;
        min?: number;
        max?: number;
        integer?: boolean;
        positive?: boolean;
        blank?: boolean;
      }

      class DataField<T = unknown> {
        constructor(options?: DataFieldOptions<T>);
      }

      class StringField<T extends string = string> extends DataField<T> {
        constructor(options?: DataFieldOptions<T>);
      }

      class HTMLField extends DataField<string> {
        constructor(options?: DataFieldOptions<string>);
      }

      class NumberField<T extends number = number> extends DataField<T> {
        constructor(options?: DataFieldOptions<T>);
      }

      class BooleanField extends DataField<boolean> {
        constructor(options?: DataFieldOptions<boolean>);
      }

      class DocumentUUIDField extends DataField<string> {
        constructor(options?: DataFieldOptions<string> & { type?: string });
      }

      class ArrayField<TElement extends DataField<unknown>> extends DataField<unknown[]> {
        constructor(element: TElement, options?: DataFieldOptions<unknown[]>);
      }

      class SchemaField<TSchema extends Record<string, DataField<unknown>>> extends DataField<
        Record<string, unknown>
      > {
        constructor(fields: TSchema, options?: DataFieldOptions<Record<string, unknown>>);
      }

      class ObjectField extends DataField<Record<string, unknown> | null> {
        constructor(options?: DataFieldOptions<Record<string, unknown> | null>);
      }
    }
  }

  namespace abstract {
    abstract class TypeDataModel<TSchema extends Record<string, unknown> = Record<string, unknown>> {
      static defineSchema(): Record<string, foundry.data.fields.DataField<unknown>>;
      static migrateData(source: Record<string, unknown>): Record<string, unknown>;
      prepareBaseData(): void;
      prepareDerivedData(): void;
      readonly parent?: Actor | Item;
    }
  }

  namespace utils {
    function getProperty(object: unknown, key: string): unknown;
    function duplicate<T>(original: T): T;
    function randomID(length?: number): string;
    const saveDataToFile:
      | ((data: string, type: string, filename: string) => void)
      | undefined;
  }

  namespace applications {
    namespace api {
      interface ApplicationTab {
        readonly id: string;
        readonly group: string;
        readonly label?: string;
        readonly active: boolean;
        readonly cssClass?: string;
      }

      interface ApplicationTabsConfiguration {
        readonly tabs: ReadonlyArray<{
          readonly id: string;
          readonly label?: string;
          readonly cssClass?: string;
        }>;
        readonly initial?: string;
        readonly labelPrefix?: string;
      }

      interface ApplicationConfiguration {
        id?: string;
        classes?: string[];
        tag?: string;
        window?: {
          title?: string;
          resizable?: boolean;
        };
        position?: {
          width?: number | "auto";
          height?: number | "auto";
        };
        form?: {
          handler?: unknown;
          submitOnChange?: boolean;
          closeOnSubmit?: boolean;
        };
        actions?: Record<string, (this: unknown, event: Event, target: HTMLElement) => void | Promise<void>>;
      }

      class ApplicationV2 {
        static TABS?: Record<string, ApplicationTabsConfiguration>;
        constructor(options?: Record<string, unknown>);
        readonly id?: string;
        readonly element: HTMLElement;
        readonly rendered?: boolean;
        readonly state?: number;
        tabGroups?: Record<string, string>;
        render(options?: Record<string, unknown> | boolean): Promise<this>;
        close(options?: Record<string, unknown>): Promise<this>;
        bringToTop?(): void;
        _prepareContext(options: Record<string, unknown>): Promise<Record<string, unknown>>;
        _prepareTabs(group: string): Record<string, ApplicationTab>;
        _onRender(context: Record<string, unknown>, options: Record<string, unknown>): void | Promise<void>;
        _onChangeForm(formConfig: unknown, event: Event): void;
      }

      class DocumentSheetV2 extends ApplicationV2 {
        readonly document: Actor | Item;
        readonly isEditable: boolean;
        _processFormData(
          event: Event | null,
          form: HTMLFormElement,
          formData: foundry.applications.ux.FormDataExtended,
        ): Record<string, unknown>;
        _processSubmitData(
          event: Event | null,
          form: HTMLFormElement,
          submitData: Record<string, unknown>,
          options?: Record<string, unknown>,
        ): Promise<unknown>;
      }

      function HandlebarsApplicationMixin<TBase extends new (...args: never[]) => ApplicationV2>(
        Base: TBase,
      ): TBase & {
        PARTS: Record<
          string,
          { template: string; scrollable?: string[]; classes?: string[]; id?: string }
        >;
      };

      class DialogV2 {
        static wait(config: {
          window?: { title?: string };
          content: string;
          buttons: Array<{
            action: string;
            label: string;
            default?: boolean;
            callback?: (event: Event, button: HTMLButtonElement, dialog: { element: HTMLElement }) => unknown;
          }>;
          render?: (event: Event, dialog: { element: HTMLElement }) => void;
          rejectClose?: boolean;
        }): Promise<unknown>;

        static confirm(config: {
          window?: { title?: string };
          content: string;
          rejectClose?: boolean;
        }): Promise<boolean | null>;
      }
    }

    const instances: Map<string, api.ApplicationV2>;

    namespace sheets {
      class ActorSheetV2 extends api.DocumentSheetV2 {
        override readonly document: Actor;
        readonly actor: Actor;
        _onDrop(event: DragEvent): Promise<unknown>;
        _onDropActor(event: DragEvent, actor: Actor): Promise<Actor | null>;
        _onDropItem(event: DragEvent, item: Item): Promise<Item | null>;
      }

      class ItemSheetV2 extends api.DocumentSheetV2 {
        override readonly document: Item;
        readonly item: Item;
        _onDrop?(event: DragEvent): Promise<unknown>;
        _onDropDocument?(event: DragEvent, document: Actor | Item): Promise<unknown>;
      }
    }

    namespace sidebar {
      class AbstractSidebarTab extends api.ApplicationV2 {
        static tabName: string;
        _canDragStart(selector: string): boolean;
        _onDragStart(event: DragEvent): void;
        _canCreateEntry(): boolean;
      }

      namespace tabs {
        class ActorDirectory extends AbstractSidebarTab {
          static DEFAULT_OPTIONS?: Record<string, unknown>;
        }
        class ItemDirectory extends AbstractSidebarTab {}
      }

      class Sidebar {
        static TABS: Record<
          string,
          {
            tooltip?: string;
            icon?: string;
            documentName?: string;
          }
        >;
      }
    }

    namespace apps {
      class FilePicker {
        constructor(options: {
          type?: string;
          current?: string;
          callback?: (path: string) => void | Promise<unknown>;
        });
        browse(): Promise<unknown>;
        static implementation?: typeof FilePicker;
      }
    }

    namespace handlebars {
      function loadTemplates(paths: string[] | Record<string, string>): Promise<unknown>;
    }

    namespace ux {
      interface FormDataExtended {
        readonly object: Record<string, unknown>;
      }

      class TextEditor {
        static implementation?: typeof TextEditor;
        static getDragEventData(event: DragEvent): Record<string, unknown>;
        static enrichHTML(
          content: string,
          options?: { secrets?: boolean; relativeTo?: Actor | Item },
        ): Promise<string>;
      }
    }
  }

  namespace documents {
    namespace collections {
      class Actors {
        static registerSheet(
          scope: string,
          sheetClass: unknown,
          options: { types?: string[]; makeDefault?: boolean; label?: string },
        ): void;
      }

      class Items {
        static registerSheet(
          scope: string,
          sheetClass: unknown,
          options: { types?: string[]; makeDefault?: boolean; label?: string },
        ): void;
      }
    }
  }

  namespace canvas {
    const loadTexture: ((src: string) => Promise<unknown>) | undefined;

    namespace placeables {
      class Token {
        actor?: Actor | null;
        document?: TokenDocument;
        mesh?: { renderable?: boolean; alpha?: number } | null;
        ruler?: { visible?: boolean; renderable?: boolean } | null;
        x?: number;
        y?: number;
        w?: number;
        h?: number;
        destroyed?: boolean;
        toGlobal?(pt: { readonly x: number; readonly y: number }): { readonly x: number; readonly y: number };
        addChildAt?<T>(child: T, index: number): T;
        addChild?<T>(child: T): T;
        _draw?(options?: Record<string, unknown>): Promise<void>;
        _refreshSize?(): void;
        _refreshMesh?(): void;
        _refreshVisibility?(): void;
        _refreshState?(): void;
        _refreshRulerDisplay?(): void;
        _onDragLeftStart?(event: unknown): void;
        _onDragLeftMove?(event: unknown): void;
        destroy?(options?: unknown): void;
      }
    }
  }
}

declare class Actor {
  readonly documentName?: string;
  id: string;
  uuid: string;
  name: string;
  type: string;
  img: string;
  folder: Folder | null;
  ownership?: Record<string, number>;
  isToken?: boolean;
  token?: TokenDocument | null;
  prototypeToken?: {
    name?: string;
    actorLink?: boolean;
    displayName?: number;
    width?: number;
    height?: number;
    disposition?: number;
    flags?: Record<string, unknown>;
  };
  flags?: Record<string, unknown>;
  system: Record<string, unknown>;
  items: {
    contents: Item[];
    get(id: string): Item | undefined;
    filter(fn: (item: Item) => boolean): Item[];
  };
  sheet?: { rendered?: boolean; render(force?: boolean): void };
  isOwner: boolean;
  testUserPermission?(user: UserDocument, permission: string | number): boolean;
  update(data: Record<string, unknown>, options?: Record<string, unknown>): Promise<Actor | undefined>;
  updateSource?(data: Record<string, unknown>): void;
  delete(options?: Record<string, unknown>): Promise<Actor | undefined>;
  toDragData?(): Record<string, unknown>;
  createEmbeddedDocuments(embeddedName: "Item", data: Record<string, unknown>[]): Promise<Item[]>;
  updateEmbeddedDocuments(embeddedName: "Item", updates: Record<string, unknown>[]): Promise<Item[]>;
  deleteEmbeddedDocuments(embeddedName: "Item", ids: string[]): Promise<Item[]>;
  prepareDerivedData(): void;
  static create(data: Record<string, unknown>): Promise<Actor | undefined>;
  static createDocuments(data: Record<string, unknown>[]): Promise<Actor[]>;
  static updateDocuments(data: Record<string, unknown>[]): Promise<Actor[]>;
  static deleteDocuments(ids: string[]): Promise<Actor[]>;
}

declare class Item {
  readonly documentName?: string;
  id: string;
  uuid: string;
  name: string;
  type: string;
  img: string;
  folder: Folder | null;
  ownership?: Record<string, number>;
  system: Record<string, unknown>;
  parent?: Actor;
  sheet?: { rendered?: boolean; render(force?: boolean): void };
  update(data: Record<string, unknown>, options?: Record<string, unknown>): Promise<Item | undefined>;
  updateSource(data: Record<string, unknown>): void;
  toObject(): Record<string, unknown>;
  toDragData?(): Record<string, unknown>;
  static createDocuments(data: Record<string, unknown>[]): Promise<Item[]>;
  static updateDocuments(data: Record<string, unknown>[]): Promise<Item[]>;
  static deleteDocuments(ids: string[]): Promise<Item[]>;
}

declare class Folder {
  id: string;
  readonly uuid?: string;
  name: string;
  type: "Actor" | "Item";
  folder: Folder | null;
  flags: Record<string, unknown>;
  update(data: Record<string, unknown>): Promise<Folder | undefined>;
  updateSource(data: Record<string, unknown>): void;
  toDragData?(): Record<string, unknown>;
  static create(data: {
    name: string;
    type: "Actor" | "Item";
    folder?: string | null;
    flags?: Record<string, unknown>;
  }): Promise<Folder | undefined>;
  static deleteDocuments(ids: string[]): Promise<Folder[]>;
}

interface TokenDocument {
  id: string;
  name?: string;
  actorId: string | null;
  actorLink: boolean;
  displayName?: number;
  width?: number;
  height?: number;
  disposition?: number;
  texture?: { src?: string | null };
  flags?: Record<string, unknown>;
  actor?: Actor | null;
  update(data: Record<string, unknown>): Promise<TokenDocument | undefined>;
  updateSource(data: Record<string, unknown>): void;
}

interface Scene {
  id: string;
  tokens: {
    contents: TokenDocument[];
  };
}

interface ChatMessageDocument {
  id: string;
  content: string;
  whisper?: string[];
  author?: { id: string } | null;
  speaker?: { actor?: string | null };
  flags: Record<string, unknown>;
  update(data: Record<string, unknown>): Promise<ChatMessageDocument | undefined>;
  delete(): Promise<ChatMessageDocument | undefined>;
}

interface RollTermResult {
  result: number;
  active?: boolean;
}

interface RollInstance {
  terms: Array<{ results?: RollTermResult[] }>;
  total: number;
  evaluate(): Promise<RollInstance>;
  toMessage(messageData?: Record<string, unknown>): Promise<unknown>;
}

declare const Roll: new (formula: string, data?: Record<string, unknown>) => RollInstance;

declare const ChatMessage: {
  getSpeaker(options?: { actor?: Actor }): Record<string, unknown>;
  create(data: Record<string, unknown>): Promise<ChatMessageDocument | undefined>;
};

declare const Hooks: {
  once(hook: string, fn: (...args: unknown[]) => void): number;
  on(hook: string, fn: (...args: unknown[]) => void): number;
};

declare const CONFIG: {
  Actor: {
    documentClass: typeof Actor;
    dataModels: Record<string, typeof foundry.abstract.TypeDataModel>;
    typeLabels?: Record<string, string>;
  };
  Item: {
    documentClass: typeof Item;
    dataModels: Record<string, typeof foundry.abstract.TypeDataModel>;
  };
  Token?: {
    objectClass?: unknown;
  };
  ui: Record<string, unknown>;
  queries?: Record<
    string,
    (data: unknown, context?: { user?: UserDocument; timeout?: number }) => unknown | Promise<unknown>
  >;
};

interface UserDocument {
  id: string;
  name?: string;
  isGM: boolean;
  isActiveGM?: boolean;
  active?: boolean;
  character?: Actor | null;
  hasPermission?(permission: string): boolean;
  query?(name: string, data?: Record<string, unknown>): Promise<unknown>;
}

declare const game: {
  actors: {
    contents: Actor[];
    get(id: string): Actor | undefined;
    filter(fn: (actor: Actor) => boolean): Actor[];
  };
  items: {
    contents: Item[];
    get(id: string): Item | undefined;
    filter(fn: (item: Item) => boolean): Item[];
  };
  folders: {
    contents: Folder[];
    find(fn: (folder: Folder) => boolean): Folder | undefined;
  };
  scenes?: {
    contents: Scene[];
  };
  messages?: {
    contents: ChatMessageDocument[];
    get(id: string): ChatMessageDocument | undefined;
  };
  settings: {
    register(
      namespace: string,
      key: string,
      options: {
        name: string;
        hint?: string;
        scope: "world" | "client";
        config: boolean;
        type: unknown;
        default: unknown;
        choices?: Record<string, string>;
        onChange?: (value: unknown) => void;
      },
    ): void;
    get(namespace: string, key: string): unknown;
    set(namespace: string, key: string, value: unknown): Promise<unknown>;
  };
  user?: UserDocument;
  users?: {
    activeGM?: UserDocument | null;
    contents?: UserDocument[];
    get?(id: string): UserDocument | undefined;
  };
  modules?: {
    get?(id: string): { active?: boolean; api?: Record<string, unknown> } | undefined;
  };
  disjunctus?: {
    importVaultData: () => Promise<unknown>;
    exportVaultData?: () => Promise<unknown>;
    deleteEverything: () => Promise<void>;
    runMigrations?: () => Promise<void>;
    syncLinkedTokens?: () => Promise<number>;
    pruneOrphanLinks?: () => Promise<number>;
    syncAllTokens?: () => Promise<number>;
    adjustSelectedClocks?: (delta: number) => Promise<number>;
    toggleStatusCardTokens?: () => Promise<number>;
    openFontPicker?: () => Promise<unknown>;
    setFonts?: (input: string | Record<string, unknown>) => Promise<unknown>;
    FONT_OPTIONS?: Record<string, unknown>;
    openGmPendingEvents?: () => unknown;
    generateNpc?: (options?: Record<string, unknown>) => Promise<Actor | null>;
    openGenerateNpcDialog?: (options?: Record<string, unknown>) => Promise<Actor | null>;
  };
};

interface PixiDisplayObject {
  visible?: boolean;
  mask?: unknown;
  destroy?(options?: unknown): void;
}

interface PixiContainerInstance extends PixiDisplayObject {
  addChild<T>(...children: T[]): T;
  removeChildren(): PixiDisplayObject[];
}

interface PixiGraphicsInstance extends PixiDisplayObject {
  clear(): void;
  circle?(x: number, y: number, r: number): PixiGraphicsInstance;
  rect?(x: number, y: number, w: number, h: number): PixiGraphicsInstance;
  roundRect?(x: number, y: number, w: number, h: number, radius: number): PixiGraphicsInstance;
  poly?(points: number[], close?: boolean): PixiGraphicsInstance;
  moveTo?(x: number, y: number): PixiGraphicsInstance;
  lineTo?(x: number, y: number): PixiGraphicsInstance;
  fill?(style: number | { color: number; alpha?: number }): PixiGraphicsInstance;
  stroke?(style: { width: number; color: number; alpha?: number }): PixiGraphicsInstance;
  lineStyle?(width: number, color: number, alpha?: number): PixiGraphicsInstance;
  beginFill?(color: number, alpha?: number): PixiGraphicsInstance;
  drawCircle?(x: number, y: number, r: number): PixiGraphicsInstance;
  drawRect?(x: number, y: number, w: number, h: number): PixiGraphicsInstance;
  drawRoundedRect?(x: number, y: number, w: number, h: number, radius: number): PixiGraphicsInstance;
  drawPolygon?(points: number[]): PixiGraphicsInstance;
  endFill?(): PixiGraphicsInstance;
}

interface PixiSpriteInstance extends PixiDisplayObject {
  x: number;
  y: number;
  anchor: { set(x: number, y?: number): void };
  scale: { set(x: number, y?: number): void };
}

interface PixiTextInstance extends PixiDisplayObject {
  x: number;
  y: number;
  width: number;
  height?: number;
  anchor: { set(x: number, y?: number): void };
  scale: { set(x: number, y?: number): void };
}

interface PixiTextureLike {
  readonly width: number;
  readonly height: number;
}

declare const PIXI:
  | {
      Container?: new () => PixiContainerInstance;
      Graphics: new () => PixiGraphicsInstance;
      Sprite?: new (texture: PixiTextureLike) => PixiSpriteInstance;
      Text?: new (text: string, style?: Record<string, unknown>) => PixiTextInstance;
    }
  | undefined;

declare const PreciseText:
  | (new (text: string, style?: Record<string, unknown>) => PixiTextInstance)
  | undefined;

declare const canvas:
  | {
      app?: { view?: HTMLElement | null; canvas?: HTMLElement | null };
      grid?: { size?: number };
      hud?: {
        token?: {
          rendered?: boolean;
          object?: { document?: TokenDocument; actor?: Actor | null };
          render(force?: boolean): void;
        };
      };
      tokens?: {
        controlled?: Array<{ actor?: Actor | null; document?: TokenDocument }>;
        placeables?: Array<{
          actor?: Actor | null;
          document?: TokenDocument;
          w?: number;
          h?: number;
          refreshClockGraphic?: () => void;
          refreshStatusCardGraphic?: () => void;
          refreshVisualOverlay?: () => void;
        }>;
      };
    }
  | undefined;

declare const ui: {
  notifications: {
    info(msg: string): void;
    warn(msg: string): void;
    error(msg: string): void;
  };
  sidebar?: {
    activeTab?: string;
    tabs?: Record<string, { render(force?: boolean | Record<string, unknown>): void }>;
  };
};

declare function fromUuid(uuid: string): Promise<Actor | Item | null>;
