package com.vegibec.recruitment;

import android.Manifest;
import android.os.Build;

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
import com.google.android.gms.nearby.connection.Strategy;

import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;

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
    private static final String SERVICE_ID = "com.vegibec.recruitment.offline-sync";
    private static final Strategy STRATEGY = Strategy.P2P_CLUSTER;

    private final Map<String, String> nearbyEndpoints = new ConcurrentHashMap<>();
    private ConnectionsClient connectionsClient;
    private boolean advertising;
    private boolean discovering;
    private boolean starting;
    private String lastError;

    private final ConnectionLifecycleCallback connectionLifecycleCallback = new ConnectionLifecycleCallback() {
        @Override
        public void onConnectionInitiated(String endpointId, ConnectionInfo connectionInfo) {
            // Discovery is enabled first. Connections will only be accepted after the
            // pre-provisioned tablet authentication layer is added.
            client().rejectConnection(endpointId);
        }

        @Override
        public void onConnectionResult(String endpointId, ConnectionResolution resolution) {
            emitStatus();
        }

        @Override
        public void onDisconnected(String endpointId) {
            emitStatus();
        }
    };

    private final EndpointDiscoveryCallback endpointDiscoveryCallback = new EndpointDiscoveryCallback() {
        @Override
        public void onEndpointFound(String endpointId, DiscoveredEndpointInfo info) {
            nearbyEndpoints.put(endpointId, info.getEndpointName());
            emitStatus();
        }

        @Override
        public void onEndpointLost(String endpointId) {
            nearbyEndpoints.remove(endpointId);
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
            call.reject("L’autorisation des appareils à proximité est requise.");
            return;
        }
        startNearby(call);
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

    private ConnectionsClient client() {
        if (connectionsClient == null) {
            connectionsClient = Nearby.getConnectionsClient(getContext());
        }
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

        AdvertisingOptions advertisingOptions = new AdvertisingOptions.Builder()
            .setStrategy(STRATEGY)
            .build();
        DiscoveryOptions discoveryOptions = new DiscoveryOptions.Builder()
            .setStrategy(STRATEGY)
            .build();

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

    private String endpointName() {
        String deviceId = getContext()
            .getSharedPreferences("nearby-sync", 0)
            .getString("device-id", null);
        if (deviceId == null) {
            deviceId = UUID.randomUUID().toString().substring(0, 6).toUpperCase();
            getContext().getSharedPreferences("nearby-sync", 0)
                .edit()
                .putString("device-id", deviceId)
                .apply();
        }
        return Build.MODEL + "-" + deviceId;
    }

    private String readableError(Exception error) {
        String message = error.getLocalizedMessage();
        return message == null || message.isBlank()
            ? "Le partage à proximité n’est pas disponible."
            : message;
    }

    private JSObject status() {
        JSObject result = new JSObject();
        result.put("active", advertising || discovering || starting);
        result.put("advertising", advertising);
        result.put("discovering", discovering);
        result.put("starting", starting);
        result.put("nearbyCount", nearbyEndpoints.size());
        if (lastError != null) result.put("error", lastError);

        JSArray endpoints = new JSArray();
        for (Map.Entry<String, String> endpoint : nearbyEndpoints.entrySet()) {
            JSObject item = new JSObject();
            item.put("id", endpoint.getKey());
            item.put("name", endpoint.getValue());
            endpoints.put(item);
        }
        result.put("endpoints", endpoints);
        return result;
    }

    private void emitStatus() {
        notifyListeners("statusChanged", status(), true);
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
        emitStatus();
    }

    @Override
    protected void handleOnDestroy() {
        stopNearby();
        super.handleOnDestroy();
    }
}
