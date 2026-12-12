import { describe, expect, it } from "vitest"
import { getIndividualDungeonRewards, getParticipantDungeonRewards } from "@/lib/dungeon-run-rewards"

const postProcessing = {
  payload: {
    result: {
      epGained: 101,
      goldGained: 51,
      fameGained: 13,
      heroesFinalState: [{ id: "hero-a" }, { id: "hero-b" }],
    },
    rewardShares: [
      { heroId: "hero-a", epGained: 51, goldGained: 26, fameGained: 7 },
      { heroId: "hero-b", epGained: 50, goldGained: 25, fameGained: 6 },
    ],
  },
}

describe("individual dungeon rewards", () => {
  it("reconstructs the same ordered integer shares used during settlement", () => {
    const run = {
      heroId: "hero-a",
      groupId: "group-1",
      epGained: 101,
      goldGained: 51,
      fameGained: 13,
      participants: [{ heroId: "hero-a" }, { heroId: "hero-b" }],
      postProcessing,
    }

    expect(getIndividualDungeonRewards(run, "hero-a")).toEqual({
      epGained: 51,
      goldGained: 26,
      fameGained: 7,
    })
    expect(getIndividualDungeonRewards(run, "hero-b")).toEqual({
      epGained: 50,
      goldGained: 25,
      fameGained: 6,
    })
    expect(getParticipantDungeonRewards(run)).toEqual([
      { heroId: "hero-a", rewards: { epGained: 51, goldGained: 26, fameGained: 7 } },
      { heroId: "hero-b", rewards: { epGained: 50, goldGained: 25, fameGained: 6 } },
    ])
  })

  it("reconstructs older durable payloads that predate persisted shares", () => {
    const run = {
      heroId: "hero-a",
      groupId: "group-1",
      epGained: 101,
      goldGained: 51,
      fameGained: 13,
      participants: [{ heroId: "hero-a" }, { heroId: "hero-b" }],
      postProcessing: {
        payload: {
          result: {
            epGained: 101,
            goldGained: 51,
            fameGained: 13,
            heroesFinalState: [{ id: "hero-a" }, { id: "hero-b" }],
          },
        },
      },
    }
    expect(getIndividualDungeonRewards(run, "hero-a")).toEqual({
      epGained: 51, goldGained: 26, fameGained: 7,
    })
  })

  it("does not misattribute a legacy group total to a participant", () => {
    const run = {
      heroId: "hero-a",
      groupId: "group-1",
      epGained: 100,
      goldGained: 50,
      fameGained: 10,
      participants: [{ heroId: "hero-a" }, { heroId: "hero-b" }],
    }
    expect(getIndividualDungeonRewards(run, "hero-b")).toBeNull()
  })

  it("keeps legacy solo totals as the hero's individual rewards", () => {
    const run = {
      heroId: "hero-a",
      epGained: 100,
      goldGained: 50,
      fameGained: 10,
      participants: [],
    }
    expect(getIndividualDungeonRewards(run, "hero-a")).toEqual({
      epGained: 100,
      goldGained: 50,
      fameGained: 10,
    })
  })
})
