import { useI18n } from "../i18n";

export function HomeSkeleton() {
  const { t } = useI18n();

  return (
    <main className="home-skeleton" aria-busy="true" aria-label={t("home.loading")} data-startup-loading="true">
      <div className="home-skeleton__row" aria-hidden="true">
        <div className="startup-block home-skeleton__heading" />
        <div className="home-skeleton__posters">
          {Array.from({ length: 7 }, (_, index) => (
            <div className="startup-block home-skeleton__poster" key={index} />
          ))}
        </div>
      </div>
      <div className="home-skeleton__hero" aria-hidden="true">
        <div className="home-skeleton__copy">
          <div className="home-skeleton__chips">
            {Array.from({ length: 4 }, (_, index) => (
              <div className="startup-block" key={index} />
            ))}
          </div>
          <div className="startup-block home-skeleton__title" />
          <div className="startup-block home-skeleton__subtitle" />
          <div className="startup-block home-skeleton__line" />
          <div className="startup-block home-skeleton__line" />
          <div className="startup-block home-skeleton__line home-skeleton__line--short" />
          <div className="home-skeleton__actions">
            {Array.from({ length: 3 }, (_, index) => (
              <div className="startup-block" key={index} />
            ))}
          </div>
        </div>
      </div>
    </main>
  );
}
