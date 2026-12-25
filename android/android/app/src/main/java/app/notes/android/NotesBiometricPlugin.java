package app.notes.android;

import android.content.Context;
import android.content.SharedPreferences;
import android.os.Build;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import androidx.annotation.NonNull;
import androidx.biometric.BiometricManager;
import androidx.biometric.BiometricPrompt;
import androidx.core.content.ContextCompat;
import androidx.fragment.app.FragmentActivity;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.security.KeyStore;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/**
 * Unlocking Notes with a fingerprint (src/core/vault.js). The notes' key is kept here locked with a key of the phone's
 * own key store, which only opens after the phone has checked a fingerprint (strong biometrics), for that one use.
 * A new fingerprint added to the phone makes the kept key unusable: the Notes password is asked again then.
 */
@CapacitorPlugin(name = "NotesBiometric")
public class NotesBiometricPlugin extends Plugin {
    private static final String ALIAS = "notes-bio", PREFS = "notes-bio", K_DATA = "data", K_IV = "iv";
    private static final int STRONG = BiometricManager.Authenticators.BIOMETRIC_STRONG;

    private SharedPreferences prefs() { return getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE); }
    private boolean can() {
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && BiometricManager.from(getContext()).canAuthenticate(STRONG) == BiometricManager.BIOMETRIC_SUCCESS;
    }

    @PluginMethod
    public void status(PluginCall call) {
        JSObject r = new JSObject();
        r.put("can", can());
        r.put("on", can() && prefs().contains(K_DATA));
        call.resolve(r);
    }

    private SecretKey key(boolean fresh) throws Exception {
        KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
        ks.load(null);
        if (!fresh && ks.containsAlias(ALIAS)) return (SecretKey) ks.getKey(ALIAS, null);
        KeyGenerator g = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        KeyGenParameterSpec.Builder b = new KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256)
            .setUserAuthenticationRequired(true);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) b.setInvalidatedByBiometricEnrollment(true);
        g.init(b.build());
        return g.generateKey();
    }

    // The phone's prompt, then what to do with the cipher it unlocked.
    private interface Then { void run(Cipher c) throws Exception; }
    private void prompt(PluginCall call, Cipher cipher, String title, String subtitle, Then then) {
        FragmentActivity act = getActivity();
        act.runOnUiThread(() -> {
            BiometricPrompt p = new BiometricPrompt(act, ContextCompat.getMainExecutor(act), new BiometricPrompt.AuthenticationCallback() {
                @Override public void onAuthenticationSucceeded(@NonNull BiometricPrompt.AuthenticationResult result) {
                    try { then.run(result.getCryptoObject().getCipher()); } catch (Exception e) { call.reject("failed"); }
                }
                @Override public void onAuthenticationError(int code, @NonNull CharSequence msg) { call.reject("cancelled"); }
            });
            BiometricPrompt.PromptInfo info = new BiometricPrompt.PromptInfo.Builder()
                .setTitle(title).setSubtitle(subtitle).setNegativeButtonText("Use password").setAllowedAuthenticators(STRONG).build();
            p.authenticate(info, new BiometricPrompt.CryptoObject(cipher));
        });
    }

    /** Keeps the notes' key (secret, base64), after a fingerprint. */
    @PluginMethod
    public void enroll(PluginCall call) {
        String secret = call.getString("secret");
        if (secret == null || !can()) { call.reject("unavailable"); return; }
        try {
            Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
            c.init(Cipher.ENCRYPT_MODE, key(true));
            prompt(call, c, "Unlock Notes with your fingerprint", "Touch the sensor to set it up", (done) -> {
                byte[] data = done.doFinal(Base64.decode(secret, Base64.NO_WRAP));
                prefs().edit().putString(K_DATA, Base64.encodeToString(data, Base64.NO_WRAP)).putString(K_IV, Base64.encodeToString(done.getIV(), Base64.NO_WRAP)).apply();
                call.resolve();
            });
        } catch (Exception e) { call.reject("failed"); }
    }

    /** The notes' key, after a fingerprint. */
    @PluginMethod
    public void unlock(PluginCall call) {
        String data = prefs().getString(K_DATA, null), iv = prefs().getString(K_IV, null);
        if (data == null || iv == null || !can()) { call.reject("unavailable"); return; }
        try {
            Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
            c.init(Cipher.DECRYPT_MODE, key(false), new GCMParameterSpec(128, Base64.decode(iv, Base64.NO_WRAP)));
            prompt(call, c, call.getString("title", "Unlock Notes"), call.getString("subtitle", "Use your fingerprint"), (done) -> {
                JSObject r = new JSObject();
                r.put("secret", Base64.encodeToString(done.doFinal(Base64.decode(data, Base64.NO_WRAP)), Base64.NO_WRAP));
                call.resolve(r);
            });
        } catch (android.security.keystore.KeyPermanentlyInvalidatedException e) {
            prefs().edit().clear().apply(); // a new fingerprint on the phone: set it up again with the password
            call.reject("changed");
        } catch (Exception e) { call.reject("failed"); }
    }

    @PluginMethod
    public void forget(PluginCall call) {
        prefs().edit().clear().apply();
        try { KeyStore ks = KeyStore.getInstance("AndroidKeyStore"); ks.load(null); ks.deleteEntry(ALIAS); } catch (Exception e) { /* none */ }
        call.resolve();
    }
}
