import java.util.Properties

plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.compose.compiler)
    alias(libs.plugins.kotlin.serialization)
}

val localProperties = Properties().apply {
    val file = rootProject.file("local.properties")
    if (file.isFile) file.inputStream().use(::load)
}

fun configuredValue(gradleProperty: String, environmentVariable: String): String? =
    providers.gradleProperty(gradleProperty).orNull
        ?: providers.environmentVariable(environmentVariable).orNull
        ?: localProperties.getProperty(gradleProperty)

fun String.asBuildConfigString(): String =
    "\"${replace("\\", "\\\\").replace("\"", "\\\"")}\""

android {
    namespace = "com.mydoners.kds"
    compileSdk = 34

    defaultConfig {
        applicationId = "com.mydoners.kds"
        minSdk = 26
        targetSdk = 34
        versionCode = 1
        versionName = "0.1.0"

        // Default backend URL for local development against an emulator
        // (10.0.2.2 is the emulator's alias for the host machine's localhost).
        // Override per-build via -PbackendUrl=..., KDS_BACKEND_URL, or a
        // local.properties entry
        // when pointing at the real deployed backend / a physical tablet on
        // the restaurant's LAN.
        val backendUrl = configuredValue("backendUrl", "KDS_BACKEND_URL")
            ?.trim()
            ?.takeIf(String::isNotEmpty)
            ?: "http://10.0.2.2:3000"
        buildConfigField("String", "BACKEND_URL", backendUrl.asBuildConfigString())

        // Default device API key for local dev only (see backend's seed script
        // output, docs/auth-contract.md #2). Overridable via
        // -PdeviceApiKey=..., KDS_DEVICE_API_KEY, or local.properties.
        // A real deployment sets this once via the (not-yet-built) first-run
        // setup screen, stored in DeviceConfig's DataStore — this BuildConfig
        // value is purely a local-dev convenience fallback.
        val deviceApiKey = configuredValue("deviceApiKey", "KDS_DEVICE_API_KEY")
            ?.trim()
            .orEmpty()
        if (deviceApiKey.isEmpty()) {
            logger.warn(
                "KDS device API key is not configured; the app will show a configuration error " +
                    "until deviceApiKey or KDS_DEVICE_API_KEY is provided.",
            )
        }
        buildConfigField("String", "DEVICE_API_KEY", deviceApiKey.asBuildConfigString())
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
        }
    }

    buildFeatures {
        compose = true
        buildConfig = true
    }

    // No composeOptions.kotlinCompilerExtensionVersion needed — the Compose
    // Compiler Gradle plugin (applied above) is Kotlin-version-matched and
    // configures itself automatically.
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    // No kotlinOptions block — with AGP's built-in Kotlin, jvmTarget
    // defaults to compileOptions.targetCompatibility above.
}

dependencies {
    implementation(libs.core.ktx)
    implementation(libs.lifecycle.runtime.ktx)
    implementation(libs.lifecycle.viewmodel.compose)
    implementation(libs.lifecycle.runtime.compose)
    implementation(libs.activity.compose)

    implementation(platform(libs.compose.bom))
    implementation(libs.compose.ui)
    implementation(libs.compose.ui.graphics)
    implementation(libs.compose.ui.tooling.preview)
    debugImplementation(libs.compose.ui.tooling)
    implementation(libs.compose.material3)
    implementation(libs.compose.material.icons.extended)

    implementation(libs.koin.android)
    implementation(libs.koin.androidx.compose)

    implementation(libs.ktor.client.core)
    implementation(libs.ktor.client.okhttp)
    implementation(libs.ktor.client.auth)
    implementation(libs.ktor.client.content.negotiation)
    implementation(libs.ktor.serialization.kotlinx.json)
    implementation(libs.ktor.client.logging)

    implementation(libs.kotlinx.serialization.json)
    implementation(libs.kotlinx.coroutines.android)

    implementation(libs.socketio.client)

    implementation(libs.datastore.preferences)

    implementation(libs.navigation.compose)
    implementation(libs.maplibre.android)

    testImplementation(libs.junit)
}
