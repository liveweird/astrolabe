// The compose pieces of scripts/cds-classlist.mjs, kept free of side effects so scripts/cds-classlist-compose.test.mjs can pin them.
//
// Why this exists: `docker compose down --rmi local` removes EVERY image of a service that has a `build:` section, even one with a fixed
// `image:` name (Compose 5 measured: it removed `image: <fixed-name>` too). The stubs of docker-compose.yaml carry fixed names
// (`astrolabe-jira-stub`, `astrolabe-flow-stub`), the same tags the main stack runs, so the teardown deleted them (2026-12-06). So the
// teardown never passes --rmi: it removes the containers, the volume and the network of its own project, then exactly the images
// this run built, each under a name scoped to the project (`ownImages`). An image the caller passed in (`--image`, `--stub-image`,
// `--flow-stub-image`) is never in that list.

// The image tags this run builds, by service: the app keeps compose's default `<project>-app`; the stubs are renamed to `<project>-...`
// in the override. A service whose image the caller supplied builds nothing and owns nothing.
export const ownImages = ({ project, image, stubImage, flowStubImage }) => [
  ...(image ? [] : [`${project}-app`]),
  ...(stubImage ? [] : [`${project}-jira-stub`]),
  ...(flowStubImage ? [] : [`${project}-flow-stub`]),
];

// `image:` + `pull_policy: never` for a supplied prebuilt image, else the project-scoped name the build is tagged with.
const imageLines = (supplied, scoped) => (supplied ? `\n    image: ${supplied}\n    pull_policy: never` : scoped ? `\n    image: ${scoped}` : "");

export const overrideYaml = ({ project, base, cdsDir, image, stubImage, flowStubImage }) => `services:
  postgres:
    container_name: ${project}-postgres
    ports: !override
      - "127.0.0.1:5941:5432"
  mailpit:
    container_name: ${project}-mailpit
    ports: !override
      - "127.0.0.1:8534:8025"
  jira-stub:${imageLines(stubImage, `${project}-jira-stub`)}
    container_name: ${project}-jira-stub
    ports: !override
      - "127.0.0.1:8600:8080"
  flow-stub:${imageLines(flowStubImage, `${project}-flow-stub`)}
    container_name: ${project}-flow-stub
    ports: !override
      - "127.0.0.1:8601:8080"
  app:${imageLines(image, null)}
    container_name: ${project}-app
    ports: !override
      - "127.0.0.1:8590:8086"
    volumes:
      - ${cdsDir}:/cds
    environment:
      MAIL_APP_URL: ${base}
      TELEMETRY_SAMPLE_INTERVAL_SECONDS: "60"
      # Record every class the JVM loads; the image's own archive is switched off so the list is the full set, not what it served.
      JAVA_OPTS: "-XX:DumpLoadedClassList=/cds/classes.lst"
      SERVER_OPTS: ""
`;

// The teardown as docker argument lists, in order: the project's containers, volumes, network (never --rmi), then each own image.
export const teardownCommands = ({ project, files, ...images }) => [
  ["compose", "-p", project, ...files.flatMap((f) => ["-f", f]), "down", "-v", "--remove-orphans"],
  ...ownImages({ project, ...images }).map((name) => ["image", "rm", name]),
];
