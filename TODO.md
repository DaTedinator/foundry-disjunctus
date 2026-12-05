This list is NOT comprehensive, it's just my personal tracking of stuff I'm noticing. Do not implement/address these issues until specifically instructed.

## Stuff AI can probably handle alone
- [x] Clock permissions need fixing in the context of the Work downtime action - players can click to update the clocks on their sheets just fine, but the project dialog's confirm button fails for lack of permissions.
- [x] Take a look at some of the other permissions re:leveling; it might just have been the clocks, but some of my players were having difficulties with some things, applying xp, etc. Maybe other bugs hidden there, just give it a full sweep.
- [x] We changed how event options look without changing Crew level up options, just make sure all the titles and subtitles are right.
- [x] I want to change how universal gear works. Crews should have items. Put it on the relations tab, a section below all the other sections - "Armory", separated by item type (like in the sidebar - weapons, armor, tools, other) and sorted by weight and then alphabetically. Then crewmembers have all those items on their sheets added for free. Any items that the player has otherwise should have a subtle glow to them, something to make it stand out a bit without making it pop. This replaces new characters getting all universal items added to their sheet.
  - Part of the system migration should be adding any items with "universal" rarity to crews, and removing them from characters.
- [x] After that change, I want to add "Merchant" as an option for NPCs. This lets me add items to the NPC, which show up on their sheet much like tutors have abilities. Then also add a "shop" button that players can click on, which opens an interface with those items and a cost in coin based on the items' rarity - common items are 1 coin, uncommon 2 coin, rare are 4 coin. Clicking a "buy" button next to the item will add it to the player's assigned character and subtract the appropriate amount of coin. If they don't have enough coin for an item on their sheet, or if they don't have an assigned character, gray out the buy buttons for items they can't buy, don't let them click it. Or better, put those items in a separate section, "Unaffordable Items."
  - Also, give items a new field - "Cost" - which lets the item have an assigned cost so we can change the cost of items if we like. 
  - Just confirming these things will all work like I'm picturing - so ideally I could have two merchants, and as long as I change the cost of the item *that is added to the merchant* rather than the "pure" version living in the sidebar, I can make one merchant sell it for cheaper and one merchant sell it for more, right?
  - Merchants should also be an upgrade available for zones, rather than an NPC merely associated with a zone. Like tutors.

## Stuff I need to do work on to enable AI to fix
- [ ] 

## Stuff that's just on me to fix
- [ ] More tutors
