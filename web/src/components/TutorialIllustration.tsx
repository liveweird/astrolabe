import { IconArrowsLeftRight, IconArrowDown, IconArrowRight, IconCamera, IconLink, IconTimelineEvent } from "@tabler/icons-react";
import { useId, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { TutorialIllustrationKind } from "../utils/tutorials";
import classes from "./TutorialIllustration.module.css";

function PlanningHierarchy() {
  const { t } = useTranslation();
  const labels = t("tutorials.illustrations.plan", { returnObjects: true });
  return (
    <div className={classes.level}>
      {labels.workStream}
      <div className={classes.level}>
        {labels.program}
        <div className={classes.level}>
          {labels.project}
          <div className={classes.level}>{labels.milestone}</div>
        </div>
      </div>
    </div>
  );
}

function DependencyLink() {
  const { t } = useTranslation();
  const labels = t("tutorials.illustrations.roadmap", { returnObjects: true });
  return (
    <div className={classes.comparison}>
      <span className={classes.node}>{labels.predecessor}</span>
      <span className={classes.connector}>
        {labels.link}
        <IconArrowRight size={18} aria-hidden="true" />
      </span>
      <span className={classes.node}>{labels.successor}</span>
      <span className={classes.result}><IconLink size={14} aria-hidden="true" />{labels.warning}</span>
    </div>
  );
}

function BaselineComparison() {
  const { t } = useTranslation();
  const labels = t("tutorials.illustrations.baselines", { returnObjects: true });
  return (
    <div className={classes.comparison}>
      <span className={`${classes.node} ${classes.frozen}`}>
        <IconCamera size={18} aria-hidden="true" />{labels.baseline}
      </span>
      <span className={classes.connector}>
        <IconArrowsLeftRight size={18} aria-hidden="true" />{labels.compare}
      </span>
      <span className={classes.node}>
        <IconTimelineEvent size={18} aria-hidden="true" />{labels.current}
      </span>
    </div>
  );
}

function CapacitySplit() {
  const { t } = useTranslation();
  const labels = t("tutorials.illustrations.capacityPools", { returnObjects: true });
  return (
    <div className={classes.split}>
      <span className={classes.node}>{labels.capacity}</span>
      <IconArrowDown size={16} aria-hidden="true" />
      <div className={classes.capacityBar} aria-hidden="true"><span /><span /></div>
      <div className={classes.sources}>
        <span className={classes.node}>{labels.product}</span>
        <span className={classes.node}>{labels.maintenance}</span>
      </div>
    </div>
  );
}

function DeviationComparison() {
  const { t } = useTranslation();
  const labels = t("tutorials.illustrations.deviations", { returnObjects: true });
  return (
    <div className={classes.split}>
      <div className={classes.sources}>
        <span className={classes.node}>{labels.plan}</span>
        <span className={classes.node}>{labels.observed}</span>
      </div>
      <IconArrowDown size={16} aria-hidden="true" />
      <span className={classes.node}>{labels.review}</span>
    </div>
  );
}

const illustrations: Record<TutorialIllustrationKind, () => ReactNode> = {
  plan: PlanningHierarchy,
  roadmap: DependencyLink,
  baselines: BaselineComparison,
  capacityPools: CapacitySplit,
  deviations: DeviationComparison,
};

export default function TutorialIllustration({ kind }: { kind: TutorialIllustrationKind }) {
  const { t } = useTranslation();
  const captionId = useId();
  const Illustration = illustrations[kind];
  return (
    <figure className={classes.figure} aria-labelledby={captionId}>
      <figcaption className={classes.caption} id={captionId}>{t(`tutorials.illustrations.${kind}.caption`)}</figcaption>
      <Illustration />
    </figure>
  );
}
