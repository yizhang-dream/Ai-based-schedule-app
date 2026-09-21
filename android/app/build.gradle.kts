import java.util.Properties

plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.android)
    alias(libs.plugins.kotlin.compose)
    alias(libs.plugins.kotlin.serialization)
}

// 正式签名：android/keystore.properties（本地文件，不进 git；丢失=无法覆盖安装，需换包名）
val keystoreProps = Properties().apply {
    val f = rootProject.file("keystore.properties")
    if (f.exists()) f.inputStream().use { load(it) }
}
val hasReleaseKey = keystoreProps.getProperty("storeFile") != null

android {
    namespace = "com.limingta.scheduleai"
    compileSdk = 36

    defaultConfig {
        applicationId = "com.limingta.scheduleai"
        minSdk = 26
        targetSdk = 36
        versionCode = 47
        versionName = "1.19.4"
    }

    signingConfigs {
        if (hasReleaseKey) {
            create("release") {
                storeFile = rootProject.file(keystoreProps.getProperty("storeFile"))
                storePassword = keystoreProps.getProperty("storePassword")
                keyAlias = keystoreProps.getProperty("keyAlias")
                keyPassword = keystoreProps.getProperty("keyPassword")
            }
        }
    }

    buildTypes {
        debug {
            // 模拟器验收通道：10.0.2.2 = 宿主机回环（本地 standalone 3100）；
            // cleartext 由 src/debug/AndroidManifest.xml 放行；release 恒为线上
            buildConfigField("String", "API_BASE_URL", "\"http://10.0.2.2:3100\"")
        }
        release {
            buildConfigField("String", "API_BASE_URL", "\"https://plan.xn--ltr42g543b.cn\"")
            isMinifyEnabled = false
            // 无本地签名配置时退回 debug 签名（CI/临时构建可用，但不能覆盖安装正式包）
            signingConfig = if (hasReleaseKey) signingConfigs.getByName("release") else signingConfigs.getByName("debug")
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }
    buildFeatures {
        compose = true
        buildConfig = true // BuildConfig.VERSION_CODE / VERSION_NAME 供自更新与菜单版本号
    }
}

dependencies {
    implementation(platform(libs.compose.bom))
    implementation(libs.compose.ui)
    implementation(libs.compose.material3)
    implementation(libs.compose.ui.tooling.preview)
    implementation(libs.activity.compose)
    implementation(libs.lifecycle.viewmodel.compose)
    implementation(libs.browser)
    implementation(libs.okhttp)
    implementation(libs.serialization.json)
    implementation(libs.datastore.preferences)
    implementation(libs.glance.appwidget)
    testImplementation(libs.junit)
    testImplementation(libs.coroutines.test)
}
