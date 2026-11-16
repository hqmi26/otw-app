package com.otwapp.malaysia.car;

import androidx.annotation.NonNull;
import androidx.car.app.CarContext;
import androidx.car.app.CarToast;
import androidx.car.app.Screen;
import androidx.car.app.model.Action;
import androidx.car.app.model.ActionStrip;
import androidx.car.app.model.Template;
import androidx.car.app.navigation.model.NavigationTemplate;

/**
 * The car screen's first page: OTW's map with Google's navigation layout on top.
 * Stage 4 is only about the map; trips, search and the turn card come in stage 5.
 */
public class MapScreen extends Screen {

    MapScreen(@NonNull CarContext carContext) {
        super(carContext);
    }

    @NonNull
    @Override
    public Template onGetTemplate() {
        // Google's navigation layout needs at least one button.
        ActionStrip buttons = new ActionStrip.Builder()
            .addAction(
                new Action.Builder()
                    .setTitle("OTW")
                    .setOnClickListener(() ->
                        CarToast.makeText(getCarContext(), "Trips on the car screen are coming next", CarToast.LENGTH_SHORT).show()
                    )
                    .build()
            )
            .build();
        return new NavigationTemplate.Builder().setActionStrip(buttons).build();
    }
}
