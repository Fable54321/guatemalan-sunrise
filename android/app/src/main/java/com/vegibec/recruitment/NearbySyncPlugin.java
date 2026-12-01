package com.vegibec.recruitment;

import android.Manifest;
import android.os.Build;
import android.util.Base64;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import com.google.android.gms.nearby.Nearby;
import com.google.android.gms.nearby.connection.AdvertisingOptions;
import com.google.android.gms.nearby.connection.ConnectionInfo;
import com.google.android.gms.nearby.connection.ConnectionLifecycleCallback;
import com.google.android.gms.nearby.connection.ConnectionResolution;
import com.google.android.gms.nearby.connection.ConnectionsClient;
import com.google.android.gms.nearby.connection.DiscoveredEndpointInfo;
import com.google.android.gms.nearby.connection.DiscoveryOptions;
import com.google.android.gms.nearby.connection.EndpointDiscoveryCallback;
import com.google.android.gms.nearby.connection.Payload;
import com.google.android.gms.nearby.connection.PayloadCallback;
import com.google.android.gms.nearby.connection.PayloadTransferUpdate;
import com.google.android.gms.nearby.connection.Strategy;

import org.json.JSONException;
import org.json.JSONObject;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;

import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;

@CapacitorPlugin(
    name = "NearbySync",
    permissions = {
        @Permission(
            alias = "nearby",
            strings = {
                Manifest.permission.BLUETOOTH_SCAN,
                Manifest.permission.BLUETOOTH_CONNECT,
                Manifest.permission.BLUETOOTH_ADVERTISE,
                Manifest.permission.NEARBY_WIFI_DEVICES
            }
        )
    }
)
public class NearbySyncPlugin extends Plugin {
    private static final String SERVICE_ID = "com.vegibec.recruitment.offline-sync.v2";
    private static final Strategy STRATEGY = Strategy.P2P_CLUSTER;
    private static final int CHUNK_CHARACTERS = 18_000;

    private final Map<String, String> nearbyEndpoints = new ConcurrentHashMap<>();
    private final Set<String> requestedEndpoints = ConcurrentHashMap.newKeySet();
    private final Set<String> connectedEndpoints = ConcurrentHashMap.newKeySet();
    private final Map<String, String> authenticatedEndpoints = new ConcurrentHashMap<>();
    private final Map<String, ChunkAccumulator> incomingChunks = new ConcurrentHashMap<>();
    private ConnectionsClient connectionsClient;
    private boolean advertising;
    private boolean discovering;
    private boolean starting;
    private String lastError;

    private final PayloadCallback payloadCallback = new PayloadCallback() {
        @Override
        public void onPayloadReceived(String endpointId, Payload payload) {
            if (payload.getType() != Payload.Type.BYTES || payload.asBytes() == null) return;
            handleMessage(endpointId, new String(payload.asBytes(), StandardCharsets.UTF_8));
        }

        @Override
        public void onPayloadTransferUpdate(String endpointId, PayloadTransferUpdate update) {
            // Byte payload delivery is complete when onPayloadReceived is called.
        }
    };

    private final ConnectionLifecycleCallback connectionLifecycleCallback = new ConnectionLifecycleCallback() {
        @Override
        public void onConnectionInitiated(String endpointId, ConnectionInfo connectionInfo) {
            nearbyEndpoints.put(endpointId, connectionInfo.getEndpointName());
            if (groupCode() == null || !matchesCurrentGroup(connectionInfo.getEndpointName())) {
                client().rejectConnection(endpointId);
                return;
            }
            client().acceptConnection(endpointId, payloadCallback);
        }

        @Override
        public void onConnectionResult(String endpointId, ConnectionResolution resolution) {
            requestedEndpoints.remove(endpointId);
            if (resolution.getStatus().isSuccess()) {
                connectedEndpoints.add(endpointId);
                sendHello(endpointId);
            } else {
                connectedEndpoints.remove(endpointId);
                authenticatedEndpoints.remove(endpointId);
            }
            emitStatus();
        }

        @Override
        public void onDisconnected(String endpointId) {
            connectedEndpoints.remove(endpointId);
            authenticatedEndpoints.remove(endpointId);
            requestedEndpoints.remove(endpointId);
            discardChunksFrom(endpointId);
            emitStatus();
        }
    };

    private final EndpointDiscoveryCallback endpointDiscoveryCallback = new EndpointDiscoveryCallback() {
        @Override
        public void onEndpointFound(String endpointId, DiscoveredEndpointInfo info) {
            String remoteName = info.getEndpointName();
            nearbyEndpoints.put(endpointId, remoteName);
            emitStatus();
            if (groupCode() == null || !matchesCurrentGroup(remoteName)) return;
            if (endpointName().compareTo(remoteName) >= 0) return;
            if (!requestedEndpoints.add(endpointId)) return;
            client().requestConnection(endpointName(), endpointId, connectionLifecycleCallback)
                .addOnFailureListener(error -> {
                    requestedEndpoints.remove(endpointId);
                    lastError = readableError(error);
                    emitStatus();
                });
        }

        @Override
        public void onEndpointLost(String endpointId) {
            if (!connectedEndpoints.contains(endpointId)) nearbyEndpoints.remove(endpointId);
            requestedEndpoints.remove(endpointId);
            emitStatus();
        }
    };

    @PluginMethod
    public void start(PluginCall call) {
        if (getPermissionState("nearby") != PermissionState.GRANTED) {
            requestPermissionForAlias("nearby", call, "nearbyPermissionCallback");
            return;
        }
        startNearby(call);
    }

    @PermissionCallback
    private void nearbyPermissionCallback(PluginCall call) {
        if (getPermissionState("nearby") != PermissionState.GRANTED) {
            call.reject("L'autorisation des appareils a proximite est requise.");
            return;
        }
        startNearby(call);
    }

    @PluginMethod
    public void configure(PluginCall call) {
        String code = normalizeCode(call.getString("groupCode", ""));
        if (code.length() < 8) {
            call.reject("Le code du groupe doit contenir au moins 8 caracteres.");
            return;
        }
        stopNearby();
        getContext().getSharedPreferences("nearby-sync", 0).edit().putString("group-code", code).apply();
        call.resolve(status());
    }

    @PluginMethod
    public void clearPairing(PluginCall call) {
        stopNearby();
        getContext().getSharedPreferences("nearby-sync", 0).edit().remove("group-code").apply();
        call.resolve(status());
    }

    @PluginMethod
    public void getStatus(PluginCall call) {
        call.resolve(status());
    }

    @PluginMethod
    public void stop(PluginCall call) {
        stopNearby();
        call.resolve(status());
    }

    @PluginMethod
    public void broadcastRecord(PluginCall call) {
        JSObject record = call.getObject("record");
        if (record == null) {
            call.reject("Donnees de partage manquantes.");
            return;
        }
        int recipients = 0;
        for (String endpointId : authenticatedEndpoints.keySet()) {
            sendChunkedRecord(endpointId, record.toString());
            recipients += 1;
        }
        JSObject result = new JSObject();
        result.put("recipientCount", recipients);
        call.resolve(result);
    }

    private ConnectionsClient client() {
        if (connectionsClient == null) connectionsClient = Nearby.getConnectionsClient(getContext());
        return connectionsClient;
    }

    private void startNearby(PluginCall call) {
        if (advertising || discovering || starting) {
            call.resolve(status());
            return;
        }
        starting = true;
        lastError = null;
        nearbyEndpoints.clear();
        emitStatus();

        AdvertisingOptions advertisingOptions = new AdvertisingOptions.Builder().setStrategy(STRATEGY).build();
        DiscoveryOptions discoveryOptions = new DiscoveryOptions.Builder().setStrategy(STRATEGY).build();

        client().startAdvertising(endpointName(), SERVICE_ID, connectionLifecycleCallback, advertisingOptions)
            .addOnSuccessListener(unused -> {
                advertising = true;
                starting = false;
                emitStatus();
            })
            .addOnFailureListener(error -> {
                advertising = false;
                starting = false;
                lastError = readableError(error);
                emitStatus();
            });

        client().startDiscovery(SERVICE_ID, endpointDiscoveryCallback, discoveryOptions)
            .addOnSuccessListener(unused -> {
                discovering = true;
                starting = false;
                emitStatus();
            })
            .addOnFailureListener(error -> {
                discovering = false;
                starting = false;
                lastError = readableError(error);
                emitStatus();
            });
        call.resolve(status());
    }

    private void sendHello(String endpointId) {
        String code = groupCode();
        if (code == null) return;
        try {
            JSONObject hello = new JSONObject();
            hello.put("t", "hello");
            hello.put("deviceId", deviceId());
            hello.put("deviceName", Build.MODEL);
            hello.put("proof", hmac(code, "hello:" + deviceId()));
            sendBytes(endpointId, hello.toString());
        } catch (Exception ignored) {
            client().disconnectFromEndpoint(endpointId);
        }
    }

    private void handleMessage(String endpointId, String raw) {
        try {
            JSONObject message = new JSONObject(raw);
            String type = message.optString("t");
            if ("hello".equals(type)) {
                authenticate(endpointId, message);
            } else if ("chunk".equals(type) && authenticatedEndpoints.containsKey(endpointId)) {
                receiveChunk(endpointId, message);
            }
        } catch (Exception ignored) {
            // Ignore malformed traffic from devices outside the configured group.
        }
    }

    private void authenticate(String endpointId, JSONObject hello) throws Exception {
        String code = groupCode();
        String remoteDeviceId = hello.optString("deviceId");
        String proof = hello.optString("proof");
        if (code == null || remoteDeviceId.isBlank() || !secureEquals(proof, hmac(code, "hello:" + remoteDeviceId))) {
            client().disconnectFromEndpoint(endpointId);
            return;
        }
        authenticatedEndpoints.put(endpointId, remoteDeviceId);
        emitStatus();
    }

    private void sendChunkedRecord(String endpointId, String recordJson) {
        String encoded = Base64.encodeToString(recordJson.getBytes(StandardCharsets.UTF_8), Base64.NO_WRAP);
        String messageId = UUID.randomUUID().toString();
        int total = Math.max(1, (encoded.length() + CHUNK_CHARACTERS - 1) / CHUNK_CHARACTERS);
        for (int index = 0; index < total; index += 1) {
            int start = index * CHUNK_CHARACTERS;
            int end = Math.min(encoded.length(), start + CHUNK_CHARACTERS);
            try {
                JSONObject chunk = new JSONObject();
                chunk.put("t", "chunk");
                chunk.put("m", messageId);
                chunk.put("i", index);
                chunk.put("n", total);
                chunk.put("d", encoded.substring(start, end));
                sendBytes(endpointId, chunk.toString());
            } catch (JSONException ignored) {
                return;
            }
        }
    }

    private void receiveChunk(String endpointId, JSONObject chunk) throws Exception {
        String messageId = chunk.optString("m");
        int index = chunk.optInt("i", -1);
        int total = chunk.optInt("n", 0);
        String data = chunk.optString("d", null);
        if (messageId.isBlank() || index < 0 || total < 1 || total > 512 || index >= total || data == null) return;

        String key = endpointId + ":" + messageId;
        ChunkAccumulator accumulator = incomingChunks.computeIfAbsent(key, unused -> new ChunkAccumulator(total));
        String complete = accumulator.add(index, data);
        if (complete == null) return;
        incomingChunks.remove(key);

        byte[] decoded = Base64.decode(complete, Base64.NO_WRAP);
        JSONObject record = new JSONObject(new String(decoded, StandardCharsets.UTF_8));
        JSObject event = new JSObject();
        event.put("record", record);
        event.put("sourceDeviceId", authenticatedEndpoints.get(endpointId));
        notifyListeners("recordReceived", event, true);
    }

    private void sendBytes(String endpointId, String value) {
        client().sendPayload(endpointId, Payload.fromBytes(value.getBytes(StandardCharsets.UTF_8)))
            .addOnFailureListener(error -> {
                lastError = readableError(error);
                emitStatus();
            });
    }

    private String normalizeCode(String value) {
        return value == null ? "" : value.toUpperCase().replaceAll("[^A-Z0-9]", "");
    }

    private String groupCode() {
        String value = getContext().getSharedPreferences("nearby-sync", 0).getString("group-code", null);
        return value == null || value.isBlank() ? null : value;
    }

    private String deviceId() {
        String value = getContext().getSharedPreferences("nearby-sync", 0).getString("device-id", null);
        if (value == null) {
            value = UUID.randomUUID().toString().substring(0, 8).toUpperCase();
            getContext().getSharedPreferences("nearby-sync", 0).edit().putString("device-id", value).apply();
        }
        return value;
    }

    private String endpointName() {
        String group = groupCode();
        return Build.MODEL + "-" + deviceId() + "~" + (group == null ? "SANS-GROUPE" : fingerprint(group));
    }

    private boolean matchesCurrentGroup(String remoteName) {
        String group = groupCode();
        return group != null && remoteName.endsWith("~" + fingerprint(group));
    }

    private String fingerprint(String value) {
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8));
            return hex(Arrays.copyOf(digest, 5));
        } catch (Exception error) {
            return "INVALID";
        }
    }

    private String hmac(String key, String value) throws Exception {
        Mac mac = Mac.getInstance("HmacSHA256");
        mac.init(new SecretKeySpec(key.getBytes(StandardCharsets.UTF_8), "HmacSHA256"));
        return hex(mac.doFinal(value.getBytes(StandardCharsets.UTF_8)));
    }

    private String hex(byte[] bytes) {
        StringBuilder result = new StringBuilder(bytes.length * 2);
        for (byte value : bytes) result.append(String.format("%02x", value & 0xff));
        return result.toString();
    }

    private boolean secureEquals(String left, String right) {
        return MessageDigest.isEqual(left.getBytes(StandardCharsets.UTF_8), right.getBytes(StandardCharsets.UTF_8));
    }

    private String readableError(Exception error) {
        String message = error.getLocalizedMessage();
        return message == null || message.isBlank() ? "Le partage a proximite n'est pas disponible." : message;
    }

    private JSObject status() {
        JSObject result = new JSObject();
        String code = groupCode();
        result.put("active", advertising || discovering || starting);
        result.put("advertising", advertising);
        result.put("discovering", discovering);
        result.put("starting", starting);
        result.put("pairingConfigured", code != null);
        if (code != null) result.put("groupCode", code);
        result.put("deviceName", Build.MODEL + "-" + deviceId());
        result.put("nearbyCount", nearbyEndpoints.size());
        result.put("connectedCount", connectedEndpoints.size());
        result.put("authenticatedCount", authenticatedEndpoints.size());
        if (lastError != null) result.put("error", lastError);

        JSArray endpoints = new JSArray();
        for (Map.Entry<String, String> endpoint : nearbyEndpoints.entrySet()) {
            JSObject item = new JSObject();
            item.put("id", endpoint.getKey());
            item.put("name", endpoint.getValue());
            item.put("connected", connectedEndpoints.contains(endpoint.getKey()));
            item.put("authenticated", authenticatedEndpoints.containsKey(endpoint.getKey()));
            endpoints.put(item);
        }
        result.put("endpoints", endpoints);
        return result;
    }

    private void emitStatus() {
        notifyListeners("statusChanged", status(), true);
    }

    private void discardChunksFrom(String endpointId) {
        incomingChunks.keySet().removeIf(key -> key.startsWith(endpointId + ":"));
    }

    private void stopNearby() {
        if (connectionsClient != null) {
            connectionsClient.stopAdvertising();
            connectionsClient.stopDiscovery();
            connectionsClient.stopAllEndpoints();
        }
        advertising = false;
        discovering = false;
        starting = false;
        nearbyEndpoints.clear();
        requestedEndpoints.clear();
        connectedEndpoints.clear();
        authenticatedEndpoints.clear();
        incomingChunks.clear();
        emitStatus();
    }

    @Override
    protected void handleOnDestroy() {
        stopNearby();
        super.handleOnDestroy();
    }

    private static final class ChunkAccumulator {
        private final String[] chunks;
        private int received;

        ChunkAccumulator(int total) {
            chunks = new String[total];
        }

        synchronized String add(int index, String value) {
            if (chunks[index] == null) {
                chunks[index] = value;
                received += 1;
            }
            if (received != chunks.length) return null;
            StringBuilder result = new StringBuilder();
            for (String chunk : chunks) result.append(chunk);
            return result.toString();
        }
    }
}
