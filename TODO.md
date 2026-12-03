This list is NOT comprehensive, it's just my personal tracking of stuff I'm noticing. Do not implement/address these issues until specifically instructed.

## Stuff AI can probably handle alone
- [x] Let events add gear to characters, not just skills
- [x] Let observers swap tabs on PC sheets
- [x] Fix XP triggers
  - **Character XP Triggers:**
    - You embodied [nature 1] or [nature 2]
    - You expressed your beliefs, heritage, or background
    - You struggled because of your ambitions or vice
  - **Crew XP Triggers:**
    - You executed a successful mission
    - You contended with challenges above your current station
    - You bolstered your crew's reputation, or developed a new one
    - You expressed the goals, drives, inner conflict, or nature of the crew
- [x] Entanglements
  - A button near each zone's heat track on the crew sheet (the real one, not the tab one) that is always pressable, but greyed out a bit unless heat is 6+.
  - Pressing the button opens a dialogue with three options, each with a dropdown ("Random" is the top option and default selection), and a fourth option to "Choose randomly" which obviously, picks randomly.
    - ##### The Authorities
      - **Stormtroopers:** Stormtroopers assail your crew, with a severity according to your current infamy - +1 if your Heat in this zone is maxed:
        0. Questioning, harassment, threats, observation.
        1. Demands for favors or **coin**, observation, with the threat of beatings (**harm 1**) if you resist.
        2. Interrogation, seizure of assets (one or two upgrades or items), with the threat of serious beatings (**harm 2**) if you resist.
        3. An arrest, destruction or seizure of assets (several upgrades, all of your banked **cred**), or the threat of severe beatings (**harm 3**) if you resist.
        4. Arrest of the whole crew, destruction/seizure of lair and all assets within, or the threat of lethal force if you resist them.
        5. Don't let level 5 happen.
      - **Under Their Thumb:** An authority (Stormtroopers, planetary government, former nobles, etc.) forces you to do their dirty work, simply because they can. Do what they demand (probably a mission that favors them) or else face reprisals as if your **infamy** was 1 higher.
      - **The Usual Suspects:** The Imperials pick up one of your connections, contacts, or vice purveyors to question them. Make a Fortune roll base on their resilience and loyalty to see how they hold up. The crew suffers **5 heat** minus the highest die.
    - ##### The Underworld
      - **Favor:** A positive status faction asks you to do something for them. Agree to do it, or lose **1 status** with them. The maximum scope of the favor depends on the level of status (see below), but a faction might ask for a lower-level favor if that's all they need.
        1. A moderate favor, involving a small loan or some effort and trouble.
        2. A serious favor, involving a large loan or some danger and effort - possibly a mission.
        3. A major favor, involving a massive loan or danger, hardship, and effort - possibly even multiple missions.
      - **Flipped:** One of the PC's **rivals** or an enemy convinces one of your clients, contacts, or patrons to switch allegiances. Remove them as an ally until you get things sorted out.
      - **Rascals:** A **cohort** or **contact** causes problems for the crew .Smooth things over with the aggrieved party or lose **status** with their faction.
      - **Show of Force:** A negative status faction moves against you. Make them an offer to back off (**coin** or **cred** equal to twice their tier is an easy answer, but not the only possibility) or got to **war** (-3 status). 
    - ##### The Force
      - **You Make a Disturbance:** Your actions have caused enough of a disturbance in the Force that anyone Force sensitive notices something is up. All Force sensitive characters and factions in the Zone are aware you're here, even if they have trouble tying it directly to you.
      - **The Dark Calls to You:** Even if you're trying to escape it, your time at the secret Sith academy has left its marks on you. Every crewmember who isn't **tempted** becomes tempted and sets their stress to **6**. Every crewmember who is tempted sets their stress to **1**. [Secret from the PCs until there are any fully-actualized characters, but if there are: Fully Actualized characters instead set their stress to 6, unless it's already higher.]

## Stuff I need to do work on to enable AI to fix
- [ ] Clock permissions may need fixing, may not - testing needed
- [ ] Merchants?
