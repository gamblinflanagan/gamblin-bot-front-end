import { cn } from "cn";
import { boardClasses } from "./board-styles";

export function LeagueTag({ league }: { league: string | null }) {
  if (league === "nfl") {
    return <span className={cn(boardClasses.chip, boardClasses.footballChip)}>Football</span>;
  }
  if (league === "fifa") {
    return <span className={cn(boardClasses.chip, boardClasses.soccerChip)}>Soccer</span>;
  }
  if (league !== null && league !== "nba") {
    return <span className={boardClasses.chip}>Other league</span>;
  }
  return null;
}
