import { postSupplyClockTickPrompt } from "../documents/clock.js";
import { recordLogNote, recordSheetChange } from "../logging/change-log.js";
import {
  compareGearByLoadAndName,
  computeShopPurchase,
  partitionShopItems,
  resolveGearCost,
  type ShopItemView,
} from "../logic/gear.js";
import { capitalizeLabel, isDefaultDocumentImage } from "../logic/text.js";
import {
  getCharacterSystem,
  getGearSystem,
  getNpcSystem,
} from "../types/system.js";
import { findUsableSupplyClockForNpc } from "./sheet-helpers.js";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

export interface MerchantShopWindowOptions extends Record<string, unknown> {
  readonly merchant: Actor;
  readonly supplyClockUuid?: string;
}

/**
 * Interactive Storefront Window allowing players to browse a Merchant NPC's embedded wares,
 * inspect items, and purchase affordable gear using their assigned Character's Coin.
 */
export class MerchantShopWindow extends HandlebarsApplicationMixin(ApplicationV2) {
  static readonly #openWindows = new Map<string, MerchantShopWindow>();

  readonly #merchant: Actor;
  #supplyClockUuid: string;

  static DEFAULT_OPTIONS: foundry.applications.api.ApplicationConfiguration = {
    classes: ["disjunctus", "event-window", "merchant-shop"],
    position: { width: 640, height: "auto" },
    window: { resizable: true, title: "Merchant Shop" },
    actions: {
      buyItem: MerchantShopWindow.prototype._onBuyItem,
      inspectItem: MerchantShopWindow.prototype._onInspectItem,
    },
  };

  static override PARTS = {
    main: {
      template: "systems/disjunctus/templates/merchant-shop.hbs",
    },
  };

  constructor(options: MerchantShopWindowOptions) {
    const key = options.merchant.uuid || options.merchant.id;
    super({
      id: `disjunctus-shop-${key.replace(/[^a-zA-Z0-9_-]/g, "-")}`,
      window: {
        resizable: true,
        title: `Shop: ${options.merchant.name}`,
      },
    });
    this.#merchant = options.merchant;
    this.#supplyClockUuid = options.supplyClockUuid?.trim() ?? "";
    MerchantShopWindow.#openWindows.set(key, this);
  }

  /**
   * Open (or focus and refresh) the `MerchantShopWindow` for a Merchant NPC Actor.
   *
   * @param merchant - Target `npc` Actor marked as a Merchant.
   * @param options - Optional storefront context (`supplyClockUuid`).
   * @returns Rendered `MerchantShopWindow` instance.
   */
  static async openForMerchant(
    merchant: Actor,
    options: { readonly supplyClockUuid?: string } = {},
  ): Promise<MerchantShopWindow> {
    const key = merchant.uuid || merchant.id;
    const existing = MerchantShopWindow.#openWindows.get(key);
    if (existing && existing.rendered) {
      if (options.supplyClockUuid !== undefined) {
        existing.#supplyClockUuid = options.supplyClockUuid.trim();
      }
      await existing.render(true);
      existing.bringToTop?.();
      return existing;
    }
    const win = new MerchantShopWindow({
      merchant,
      ...(options.supplyClockUuid ? { supplyClockUuid: options.supplyClockUuid } : {}),
    });
    await win.render(true);
    return win;
  }

  /**
   * Re-render every currently open `MerchantShopWindow` (e.g., when buyer Coin updates).
   */
  static refreshAll(): void {
    for (const win of MerchantShopWindow.#openWindows.values()) {
      if (win.rendered) {
        void win.render();
      }
    }
  }

  /**
   * Re-render any open `MerchantShopWindow` bound to `merchantUuid`.
   *
   * @param merchantUuid - Merchant Actor UUID.
   */
  static refreshForMerchant(merchantUuid: string): void {
    const win = MerchantShopWindow.#openWindows.get(merchantUuid);
    if (win && win.rendered) {
      void win.render();
    }
  }

  #resolveBuyer(): Actor | null {
    const assigned = game.user?.character;
    if (!assigned || !("items" in assigned) || assigned.type !== "character") {
      return null;
    }
    return assigned.isOwner ? assigned : null;
  }

  override async _prepareContext(_options: Record<string, unknown>): Promise<Record<string, unknown>> {
    const npcSys = getNpcSystem(this.#merchant);
    const buyer = this.#resolveBuyer();
    const buyerCoin = buyer ? getCharacterSystem(buyer).coin : null;

    const rawItems: ShopItemView[] = this.#merchant.items.contents
      .filter((i) => i.type === "gear")
      .map((item) => {
        const gSys = getGearSystem(item);
        const cost = resolveGearCost(gSys.cost, gSys.rarity);
        return {
          id: item.id,
          name: item.name,
          load: gSys.load,
          loadLabel: `${gSys.load} Load`,
          fine: gSys.fine,
          rarity: gSys.rarity,
          rarityLabel: capitalizeLabel(gSys.rarity),
          cost,
          hasCustomCost: gSys.cost !== null,
          summary: gSys.summary,
        };
      })
      .sort(compareGearByLoadAndName);

    const { affordable, unaffordable } = partitionShopItems(rawItems, buyerCoin);

    return {
      merchantName: this.#merchant.name,
      merchantSlug: npcSys.slug,
      merchantImg: this.#merchant.img,
      hasCustomImage: !isDefaultDocumentImage(this.#merchant.img),
      hasBuyer: buyer !== null,
      buyerName: buyer?.name ?? "",
      buyerCoin: buyerCoin ?? 0,
      hasAnyItems: rawItems.length > 0,
      affordableItems: affordable,
      unaffordableItems: unaffordable,
      hasAffordable: affordable.length > 0,
      hasUnaffordable: unaffordable.length > 0,
      unaffordableReason: buyer === null ? "Assign a character to buy items" : "Not enough Coin",
    };
  }

  async _onInspectItem(_event: Event, target: HTMLElement): Promise<void> {
    const itemId = target.closest<HTMLElement>("[data-shop-item-id]")?.dataset.shopItemId;
    if (!itemId) return;
    this.#merchant.items.get(itemId)?.sheet?.render(true);
  }

  async _onBuyItem(_event: Event, target: HTMLElement): Promise<void> {
    const itemId = target.closest<HTMLElement>("[data-shop-item-id]")?.dataset.shopItemId;
    const item = itemId ? this.#merchant.items.get(itemId) : undefined;
    if (!item || item.type !== "gear") return;

    const buyer = this.#resolveBuyer();
    if (!buyer) {
      ui.notifications.warn("Assign an owned Character to your user before buying items.");
      await this.render();
      return;
    }

    const gSys = getGearSystem(item);
    const cost = resolveGearCost(gSys.cost, gSys.rarity);
    const prevCoin = getCharacterSystem(buyer).coin;
    const purchase = computeShopPurchase(prevCoin, cost);

    if (!purchase.canAfford) {
      ui.notifications.warn(
        `${buyer.name} does not have enough Coin for ${item.name} (costs ${cost} Coin, has ${prevCoin}).`,
      );
      await this.render();
      return;
    }

    const clonedData = item.toObject() as Record<string, unknown>;
    const rawSys =
      typeof clonedData.system === "object" && clonedData.system !== null
        ? (clonedData.system as Record<string, unknown>)
        : {};
    clonedData.system = { ...rawSys, carried: false };

    await buyer.createEmbeddedDocuments("Item", [clonedData]);

    if (purchase.coinSpent > 0) {
      await buyer.update({ "system.coin": purchase.nextCoin });
      await recordSheetChange(
        "coinStash",
        buyer,
        `Bought ${item.name} from ${this.#merchant.name}: Coin ${prevCoin} → ${purchase.nextCoin}`,
        "system.coin",
        prevCoin,
        purchase.nextCoin,
      );
    } else {
      await recordLogNote(
        "gear",
        buyer,
        `Acquired ${item.name} from ${this.#merchant.name} (0 Coin)`,
      );
    }

    ui.notifications.info(
      `${buyer.name} bought ${item.name} for ${purchase.coinSpent} Coin.`,
    );
    const supplyClock = await findUsableSupplyClockForNpc(
      buyer,
      this.#merchant,
      this.#supplyClockUuid,
    );
    if (supplyClock) {
      await postSupplyClockTickPrompt(
        supplyClock,
        buyer,
        `Purchased ${item.name} from Supply Merchant: ${this.#merchant.name}`,
      );
    }
    await this.render();
  }
}
