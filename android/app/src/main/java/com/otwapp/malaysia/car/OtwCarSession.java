package com.otwapp.malaysia.car;

import android.content.Intent;
import android.content.res.Configuration;
import androidx.annotation.NonNull;
import androidx.car.app.AppManager;
import androidx.car.app.Screen;
import androidx.car.app.Session;

/** OTW on one car screen: the map underneath, and the screen Android draws on top of it. */
public class OtwCarSession extends Session {

    private CarMapSurface map;

    @NonNull
    @Override
    public Screen onCreateScreen(@NonNull Intent intent) {
        map = new CarMapSurface(getCarContext());
        getCarContext().getCarService(AppManager.class).setSurfaceCallback(map);
        getLifecycle().addObserver(map);
        return new MapScreen(getCarContext());
    }

    /** Day or night on the car's screen. */
    @Override
    public void onCarConfigurationChanged(@NonNull Configuration newConfiguration) {
        if (map != null) map.setDark(getCarContext().isDarkMode());
    }
}
