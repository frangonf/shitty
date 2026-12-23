package com.frangonf.shitty

import android.content.Context
import android.security.keystore.KeyInfo
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import java.security.KeyStore
import javax.crypto.SecretKeyFactory

@RunWith(AndroidJUnit4::class)
class DeviceKeyVaultTest {
    // Tauri also has an activity-aware constructor. Select the non-contextual
    // overload explicitly and keep Jackson out of the app's public dependencies.
    private fun testInvoke(
        command: String,
        args: String,
        response: (Long, String) -> Unit,
    ): app.tauri.plugin.Invoke {
        val mapper = Class.forName("com.fasterxml.jackson.databind.ObjectMapper")
        val constructor = app.tauri.plugin.Invoke::class.java.getConstructor(
            java.lang.Long.TYPE, String::class.java, java.lang.Long.TYPE, java.lang.Long.TYPE,
            Function2::class.java, String::class.java, mapper,
        )
        return constructor.newInstance(1L, command, 1L, 2L, response, args, mapper.getConstructor().newInstance())
    }

    private inner class AuthenticatedCalls(
        private val scenario: androidx.test.core.app.ActivityScenario<KeyVaultTestActivity>,
    ) {
        private val instrumentation = InstrumentationRegistry.getInstrumentation()
        private val pin = InstrumentationRegistry.getArguments().getString("keyVaultPin")
        init {
            org.junit.Assume.assumeTrue("Supply keyVaultPin on a disposable secured emulator", pin != null && pin.matches(Regex("[0-9]{4,12}")))
        }

        fun invokeAndAuthenticate(
            command: String,
            args: String,
            expectedCallback: Long = 1,
            existing: KeyStorePlugin? = null,
            authenticate: Boolean = true,
        ): org.json.JSONObject {
            val result = java.util.concurrent.atomic.AtomicReference<Pair<Long, String>>()
            val done = java.util.concurrent.CountDownLatch(1)
            scenario.onActivity { activity ->
                val response: (Long, String) -> Unit = { callback, data -> result.set(Pair(callback, data)); done.countDown() }
                val invoke = testInvoke(command, args, response)
                val plugin = existing ?: KeyStorePlugin(activity)
                when (command) {
                    "save" -> plugin.save(invoke)
                    "unlock" -> plugin.unlock(invoke)
                    "netbirdSave" -> plugin.netbirdSave(invoke)
                    "netbirdUnlock" -> plugin.netbirdUnlock(invoke)
                    "netbirdForget" -> plugin.netbirdForget(invoke)
                    "netbirdStatus" -> plugin.netbirdStatus(invoke)
                    else -> error("Unknown command")
                }
            }
            if (!authenticate) {
                // A cached unlock must answer without showing any prompt.
                assertTrue("Cached unlock did not complete", done.await(5, java.util.concurrent.TimeUnit.SECONDS))
                assertEquals(result.get().second, expectedCallback, result.get().first)
                return org.json.JSONObject(result.get().second.takeUnless { it == "null" } ?: "{}")
            }
            val deadline = android.os.SystemClock.elapsedRealtime() + 10000
            fun hasPin(node: android.view.accessibility.AccessibilityNodeInfo?): Boolean {
                if (node == null) return false
                if (node.text?.toString()?.contains("PIN") == true) return true
                return (0 until node.childCount).any { hasPin(node.getChild(it)) }
            }
            while (!hasPin(instrumentation.uiAutomation.rootInActiveWindow) && done.count > 0 && android.os.SystemClock.elapsedRealtime() < deadline) {
                android.os.SystemClock.sleep(50)
            }
            android.os.ParcelFileDescriptor.AutoCloseInputStream(
                instrumentation.uiAutomation.executeShellCommand("input text $pin")
            ).use { it.readBytes() }
            android.os.ParcelFileDescriptor.AutoCloseInputStream(
                instrumentation.uiAutomation.executeShellCommand("input keyevent 66")
            ).use { it.readBytes() }
            assertTrue("Device authentication did not complete", done.await(15, java.util.concurrent.TimeUnit.SECONDS))
            assertEquals(result.get().second, expectedCallback, result.get().first)
            return org.json.JSONObject(result.get().second.takeUnless { it == "null" } ?: "{}")
        }
    }

    @Test
    fun netbirdIdentityIsIsolatedAndRequiresAuthenticationAfterReopening() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val vault = DeviceKeyVault(context, DeviceKeyVault.Purpose.NETBIRD)
        org.junit.Assume.assumeTrue("Use a fresh test device", vault.list().isEmpty())
        androidx.test.core.app.ActivityScenario.launch(KeyVaultTestActivity::class.java).use { scenario ->
            val calls = AuthenticatedCalls(scenario)
            val payload = """{"identity":"synthetic-netbird-identity"}"""
            try {
                calls.invokeAndAuthenticate("netbirdSave", payload)
                val id = vault.list().single().getString("id")
                val file = java.io.File(context.noBackupFilesDir, "netbird/$id.json")
                assertFalse(file.readText().contains("synthetic-netbird-identity"))
                val status = calls.invokeAndAuthenticate("netbirdStatus", "{}", authenticate = false)
                assertTrue(status.getBoolean("saved"))
                assertFalse(status.has("identity"))
                assertTrue(DeviceKeyVault(context).list().none { it.getString("id") == id })
                assertThrows(Exception::class.java) { DeviceKeyVault(context).beginLoad(id) }
                assertThrows(Exception::class.java) { vault.beginLoad(id).finish() }
                val loaded = calls.invokeAndAuthenticate("netbirdUnlock", "{}")
                assertEquals("synthetic-netbird-identity", loaded.getString("identity"))
                calls.invokeAndAuthenticate("netbirdForget", "{}", authenticate = false)
                assertFalse(file.exists())
                assertFalse(KeyStore.getInstance("AndroidKeyStore").apply { load(null) }.containsAlias("shitty.netbird.$id"))
            } finally {
                vault.list().forEach { vault.delete(it.getString("id")) }
            }
        }
    }

    @Test
    fun authenticatedSaveAndUnlockSurviveReopeningAndCacheOnlyForTheAppRun() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val vault = DeviceKeyVault(context)
        var savedId: String? = null
        androidx.test.core.app.ActivityScenario.launch(KeyVaultTestActivity::class.java).use { scenario ->
            val calls = AuthenticatedCalls(scenario)
            assertTrue(vault.available())
            try {
                val saved = calls.invokeAndAuthenticate("save", """{"name":"Roundtrip test","privateKey":"synthetic-private-key","fingerprint":"SHA256:test"}""")
                savedId = saved.getString("id")
                val file = java.io.File(context.noBackupFilesDir, "ssh-keys/$savedId.json")
                assertFalse(file.readText().contains("synthetic-private-key"))
                val reopened = DeviceKeyVault(context)
                assertTrue(reopened.list().any { it.getString("id") == savedId })
                // Recent authentication must not authorize a second operation.
                assertThrows(Exception::class.java) { reopened.beginLoad(savedId!!).finish() }
                lateinit var session: KeyStorePlugin
                scenario.onActivity { session = KeyStorePlugin(it) }
                val unlockArgs = """{"id":"$savedId","destination":"user@example.com"}"""
                val loaded = calls.invokeAndAuthenticate("unlock", unlockArgs, existing = session)
                assertEquals("synthetic-private-key", loaded.getString("privateKey"))
                // Same app run: reuse the unlocked key without another prompt.
                val cached = calls.invokeAndAuthenticate("unlock", unlockArgs, existing = session, authenticate = false)
                assertEquals("synthetic-private-key", cached.getString("privateKey"))
                // Closing shitty (activity destroyed) forgets it; a new run must authenticate.
                scenario.onActivity { session.onDestroy(it) }
                val again = calls.invokeAndAuthenticate("unlock", unlockArgs, existing = session)
                assertEquals("synthetic-private-key", again.getString("privateKey"))
                val tampered = org.json.JSONObject(file.readText()).put("name", "Tampered label")
                file.writeText(tampered.toString())
                val rejected = calls.invokeAndAuthenticate("unlock", """{"id":"$savedId"}""", 2)
                assertFalse(rejected.has("privateKey"))
            } finally {
                savedId?.let { vault.delete(it) }
            }
        }
    }

    @Test
    fun cancellingTheNativePromptNeverSavesOrReturnsAKey() {
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        val vault = DeviceKeyVault(instrumentation.targetContext)
        val before = vault.list().map { it.getString("id") }.toSet()
        val result = java.util.concurrent.atomic.AtomicReference<Pair<Long, String>>()
        androidx.test.core.app.ActivityScenario.launch(KeyVaultTestActivity::class.java).use { scenario ->
            scenario.onActivity { activity ->
                val plugin = KeyStorePlugin(activity)
                val sendResponse: (Long, String) -> Unit = { callback, data -> result.set(Pair(callback, data)) }
                val invoke = testInvoke(
                    "save",
                    """{"name":"Cancelled test","privateKey":"synthetic-private-key","fingerprint":"SHA256:test"}""",
                    sendResponse,
                )
                plugin.save(invoke)
                plugin.onDestroy(activity)
            }
            instrumentation.waitForIdleSync()
        }
        assertNotNull(result.get())
        assertEquals(2L, result.get().first)
        assertFalse(result.get().second.contains("synthetic-private-key"))
        assertEquals(before, vault.list().map { it.getString("id") }.toSet())
    }

    @Test
    fun malformedIdsCannotReadOrDeleteFilesOutsideTheVault() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val vault = DeviceKeyVault(context)
        for (id in listOf("../outside", "", "not-a-uuid")) {
            assertThrows(Exception::class.java) { vault.beginLoad(id) }
            assertThrows(Exception::class.java) { vault.delete(id) }
        }
    }

    @Test
    fun corruptedRecordsRemainDeletableFromTheKeyList() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val vault = DeviceKeyVault(context)
        val id = java.util.UUID.randomUUID().toString()
        val directory = java.io.File(context.noBackupFilesDir, "ssh-keys").apply { mkdirs() }
        java.io.File(directory, "$id.json").writeText("corrupted record")
        try {
            val item = vault.list().single { it.getString("id") == id }
            assertEquals("Unreadable key — delete and re-import", item.getString("name"))
        } finally { vault.delete(id) }
    }

    @Test
    fun deletingRemovesBothCiphertextAndItsWrappingKey() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val vault = DeviceKeyVault(context)
        val id = java.util.UUID.randomUUID().toString()
        val directory = java.io.File(context.noBackupFilesDir, "ssh-keys").apply { mkdirs() }
        val file = java.io.File(directory, "$id.json")
        // Deletion must also recover corrupted or invalidated records without decrypting them.
        file.writeText("corrupted ciphertext")
        val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        val generator = javax.crypto.KeyGenerator.getInstance("AES", "AndroidKeyStore")
        generator.init(android.security.keystore.KeyGenParameterSpec.Builder("shitty.ssh.$id", 3)
            .setBlockModes("GCM").setEncryptionPaddings("NoPadding").build())
        generator.generateKey()
        vault.delete(id)
        assertFalse(file.exists())
        assertFalse(store.containsAlias("shitty.ssh.$id"))
    }

    @Test
    fun savingRequiresAnAuthenticatedKeystoreOperation() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val vault = DeviceKeyVault(context)
        if (!vault.available()) {
            assertThrows(Exception::class.java) {
                vault.beginSave("Test key", "synthetic-private-key", "SHA256:test")
            }
            return
        }
        val pending = vault.beginSave("Test key", "synthetic-private-key", "SHA256:test")
        try {
            val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
            val key = store.getKey("shitty.ssh." + pending.id, null)
            val info = SecretKeyFactory.getInstance("AES", "AndroidKeyStore")
                .getKeySpec(key as javax.crypto.SecretKey, KeyInfo::class.java) as KeyInfo
            assertTrue(info.isUserAuthenticationRequired)
            assertNull(key.encoded)
            assertEquals(android.security.keystore.KeyProperties.AUTH_BIOMETRIC_STRONG or
                android.security.keystore.KeyProperties.AUTH_DEVICE_CREDENTIAL, info.userAuthenticationType)
            assertEquals(0, info.userAuthenticationValidityDurationSeconds)
            assertThrows(Exception::class.java) { pending.finish() }
            assertFalse(vault.list().any { it.getString("id") == pending.id })
        } finally {
            pending.close()
        }
        val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        assertFalse(store.containsAlias("shitty.ssh." + pending.id))
    }
}
