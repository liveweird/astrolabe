rootProject.name = "astrolabe"

pluginManagement {
    val foojayResolverVersion = providers.gradleProperty("foojayResolverVersion").get()
    plugins {
        id("org.gradle.toolchains.foojay-resolver-convention") version foojayResolverVersion
    }
    repositories {
        mavenCentral()
        gradlePluginPortal()
    }
}

dependencyResolutionManagement {
    repositories {
        mavenCentral()
        maven {
            url = uri("https://plugins.gradle.org/m2")
            content {
                includeGroup("org.gradle.toolchains.foojay-resolver-convention")
                includeGroup("org.gradle.toolchains")
            }
        }
    }
    versionCatalogs {
        create("ktorLibs").from("io.ktor:ktor-version-catalog:3.6.1")
    }
}

plugins {
    id("org.gradle.toolchains.foojay-resolver-convention")
}

// CI keeps the local build cache outside `~/.gradle/caches`, which `setup-java`'s `cache: gradle` archives under a key without the sources (`ci.yml`, Astrolabe WHY 4); unset, the default directory.
System.getenv("ASTROLABE_BUILD_CACHE_DIR")?.let { dir -> buildCache { local { directory = file(dir) } } }

include(":core")
include(":server")
