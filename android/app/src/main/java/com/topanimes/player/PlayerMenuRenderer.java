package com.topanimes.player;

import android.app.Activity;
import android.content.res.ColorStateList;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.ColorDrawable;
import android.graphics.drawable.Drawable;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.RippleDrawable;
import android.os.Build;
import android.text.TextUtils;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.FrameLayout;
import android.widget.ImageButton;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import java.util.List;
import java.util.Locale;

/**
 * Draws the player menus with the web player's look (src/components/PlayerSettingsMenu.tsx):
 * the gear's cards, Qualidade, Velocidade and Escala de Tela. It holds no rules: the Activity
 * hands it what to show (PlayerMenuComposer) and every tap goes back through PlayerMenuActions.
 */
final class PlayerMenuRenderer {
    private static final int CARD = 0xFF11151E;
    private static final int CARD_ACTIVE = 0xFF161B26;
    private static final int BORDER = 0x17FFFFFF; // white 9%
    private static final int ORANGE = 0xFFF97316;
    private static final int ORANGE_400 = 0xFFFB923C;
    private static final int ORANGE_300 = 0xFFFDBA74;
    private static final int WHITE = 0xFFFFFFFF;
    private static final int SLATE_200 = 0xFFE2E8F0;
    private static final int SLATE_300 = 0xFFCBD5E1;
    private static final int SLATE_400 = 0xFF94A3B8;
    private static final int SLATE_500 = 0xFF64748B;
    private static final int SKY_400 = 0xFF38BDF8;
    private static final int ON_ORANGE = 0xFF0B0D12;
    private static final int ACTIONS_BACKGROUND = 0xFF0E1118;
    private static final int PRESSED = 0x1FFFFFFF;
    private static final Locale PT_BR = Locale.forLanguageTag("pt-BR");

    // Pills and badges: { text, border, background }.
    private static final int[] PILL_ORANGE = { ORANGE_300, 0x59F97316, 0x1FF97316 };
    private static final int[] PILL_NEUTRAL = { SLATE_300, 0x1AFFFFFF, 0x0AFFFFFF };
    private static final int[] BADGE_ACTIVE = { ORANGE_300, 0x59F97316, 0x26F97316 };
    private static final int[] BADGE_IDLE = { SLATE_400, 0x1AFFFFFF, 0x0DFFFFFF };
    // The gear's audio label (PlayerSettingsMenu.tsx:61); rose, violet and slate stay neutral.
    private static final int[] AUDIO_EMERALD = { 0xFF6EE7B7, 0x5910B981, 0x2610B981 };
    private static final int[] AUDIO_SKY = { 0xFF7DD3FC, 0x590EA5E9, 0x260EA5E9 };
    private static final int[] AUDIO_AMBER = { 0xFFFDE68A, 0x59F59E0B, 0x26F59E0B };
    private static final int[] AUDIO_NEUTRAL = { SLATE_300, 0x26FFFFFF, 0x0FFFFFFF };

    private final Activity activity;
    private final View card;
    private final View header;
    private final ImageView back;
    private final TextView title;
    private final LinearLayout headerTabs;
    private final ImageButton close;
    private final ScrollView scroll;
    private final LinearLayout items;
    private final PlayerMenuActions actions;
    private final float density;
    private final Typeface semibold;
    private final Typeface medium;
    private final Typeface mono;
    /** Where the back arrow and the system back go; null closes the menu. */
    private String backScreen;
    private String shownScreen;

    PlayerMenuRenderer(
        Activity activity,
        View card,
        View header,
        ImageView back,
        TextView title,
        LinearLayout headerTabs,
        ImageButton close,
        ScrollView scroll,
        LinearLayout items,
        PlayerMenuActions actions
    ) {
        this.activity = activity;
        this.card = card;
        this.header = header;
        this.back = back;
        this.title = title;
        this.headerTabs = headerTabs;
        this.close = close;
        this.scroll = scroll;
        this.items = items;
        this.actions = actions;
        this.density = activity.getResources().getDisplayMetrics().density;
        this.medium = Typeface.create("sans-serif-medium", Typeface.NORMAL);
        this.semibold = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
            ? Typeface.create(Typeface.DEFAULT, 600, false)
            : medium;
        this.mono = Typeface.create(Typeface.MONOSPACE, Typeface.BOLD);
        back.setOnClickListener(v -> {
            if (backScreen != null) actions.openScreen(backScreen);
        });
        close.setOnClickListener(v -> actions.closeMenu());
    }

    /**
     * Side panel with the full height when the screen is wider than tall; otherwise a bottom
     * sheet as tall as its content, up to placement.maxHeightDp. The "Áudio e Legendas" panel
     * always takes the full height and scrolls under its fixed first row.
     */
    void applyPlacement(PlayerMenuPlacement placement, boolean tracksPanel) {
        ViewGroup.LayoutParams current = card.getLayoutParams();
        FrameLayout.LayoutParams lp = current instanceof FrameLayout.LayoutParams
            ? (FrameLayout.LayoutParams) current
            : new FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        int margin = dp(placement.marginDp);
        lp.width = dp(placement.widthDp);
        lp.height = placement.sidePanel || tracksPanel
            ? ViewGroup.LayoutParams.MATCH_PARENT
            : ViewGroup.LayoutParams.WRAP_CONTENT;
        lp.gravity = placement.sidePanel
            ? Gravity.END | Gravity.CENTER_VERTICAL
            : Gravity.BOTTOM | Gravity.CENTER_HORIZONTAL;
        lp.setMarginStart(margin);
        lp.setMarginEnd(margin);
        lp.topMargin = dp(placement.topInsetDp());
        lp.bottomMargin = margin;
        card.setLayoutParams(lp);

        LinearLayout.LayoutParams scrollParams = (LinearLayout.LayoutParams) scroll.getLayoutParams();
        scrollParams.height = tracksPanel ? 0 : ViewGroup.LayoutParams.WRAP_CONTENT;
        scrollParams.weight = tracksPanel ? 1f : 0f;
        scroll.setLayoutParams(scrollParams);
    }

    void showMain(PlayerMenuComposer.MainView view) {
        begin("main", "Configurações", null);
        LinearLayout cards = column(6);
        cards.addView(navCard(
            R.drawable.ic_menu_sliders, ORANGE_400, 0x24F97316,
            "Qualidade", view.qualitySummary,
            pill(view.qualityLabel, PILL_ORANGE, 11f, mono),
            () -> actions.openScreen("quality")
        ));
        cards.addView(navCard(
            R.drawable.ic_menu_languages, SKY_400, 0x240EA5E9,
            "Áudio e Legendas", view.audioSummary,
            pill(view.audioLabel.toUpperCase(PT_BR), audioColors(view.audioTone), 10.5f, mono),
            () -> actions.openScreen("tracks:audio")
        ));
        cards.addView(navCard(
            R.drawable.ic_menu_gauge, SLATE_300, 0x0FFFFFFF,
            "Velocidade", "",
            pill(view.speedLabel, view.speedChanged ? PILL_ORANGE : PILL_NEUTRAL, 11f, mono),
            () -> actions.openScreen("speed")
        ));
        TextView scaleLabel = pill(view.scaleLabel, view.scaleChanged ? PILL_ORANGE : PILL_NEUTRAL, 11f, medium);
        scaleLabel.setMaxWidth(dp(130));
        cards.addView(navCard(
            R.drawable.ic_menu_maximize, SLATE_300, 0x0FFFFFFF,
            "Escala de Tela", "", scaleLabel,
            () -> actions.openScreen("scale")
        ));
        items.addView(cards);

        LinearLayout block = new LinearLayout(activity);
        block.setOrientation(LinearLayout.VERTICAL);
        block.setBackground(surface(ACTIONS_BACKGROUND, 0x14FFFFFF, 12, false));
        block.setClipToOutline(true);
        if (view.showRestart) {
            addActionRow(block, R.drawable.ic_menu_rotate_ccw, "Reiniciar do início", "", actions::restartFromBeginning);
        }
        addActionRow(
            block,
            R.drawable.ic_menu_screen_rotation,
            "Girar tela",
            view.landscape ? "Paisagem" : "Retrato",
            actions::toggleOrientation
        );
        LinearLayout.LayoutParams blockParams = matchWidth();
        blockParams.topMargin = dp(10);
        items.addView(block, blockParams);
    }

    void showQuality(PlayerMenuComposer.QualityView view, boolean canGoBack) {
        begin("quality", "Qualidade", canGoBack ? "main" : null);
        LinearLayout list = column(6);
        for (PlayerMenuModel.QualityOption option : view.options) {
            list.addView(option.readOnly
                ? singleQuality(option)
                : qualityOption(option, option.streamIndex == view.activeStreamIndex));
        }
        items.addView(list);
    }

    void showSpeed(float[] options, float current, boolean canGoBack) {
        begin("speed", "Velocidade", canGoBack ? "main" : null);
        final int columns = 3;
        LinearLayout grid = column(6);
        LinearLayout line = null;
        for (int i = 0; i < options.length; i++) {
            if (i % columns == 0) {
                line = row(6);
                grid.addView(line);
            }
            float speed = options[i];
            line.addView(
                speedCell(speed, Math.abs(speed - current) < 0.01f),
                new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
            );
        }
        // Keeps the cells of a short last line one column wide.
        for (int i = options.length % columns; line != null && i > 0 && i < columns; i++) {
            line.addView(new View(activity), new LinearLayout.LayoutParams(0, 0, 1f));
        }
        items.addView(grid);
    }

    /** Without a model, modes carry SCALE_LABELS and no description. */
    void showScale(List<PlayerMenuModel.ScaleMode> modes, int currentIndex, boolean canGoBack) {
        begin("scale", "Escala de Tela", canGoBack ? "main" : null);
        LinearLayout list = column(6);
        for (PlayerMenuModel.ScaleMode mode : modes) {
            boolean active = mode.index == currentIndex;
            LinearLayout option = optionRow(active, 46, true);
            LinearLayout texts = new LinearLayout(activity);
            texts.setOrientation(LinearLayout.VERTICAL);
            texts.addView(text(mode.label, 12.5f, WHITE, semibold, 1));
            if (!mode.description.isEmpty()) {
                texts.addView(text(mode.description, 11f, SLATE_400, Typeface.DEFAULT, 2), topMargin(2));
            }
            option.addView(texts, weighted());
            if (active) option.addView(check(), checkParams());
            int index = mode.index;
            option.setOnClickListener(v -> actions.selectScale(index));
            list.addView(option);
        }
        items.addView(list);
    }

    /**
     * For the screens the Activity still draws itself (Transmitir para TV): the header gets the
     * back arrow when backTarget is set and the caller writes the title and the rows.
     */
    void showLegacy(String screen, String backTarget) {
        prepare(screen, backTarget);
        back.setContentDescription("Voltar");
        close.setContentDescription("Fechar");
    }

    /** The system back does what the back arrow does, or closes the menu. */
    void goBack() {
        if (backScreen != null) {
            actions.openScreen(backScreen);
        } else {
            actions.closeMenu();
        }
    }

    /** The next screen shown starts at the top. */
    void onMenuClosed() {
        shownScreen = null;
    }

    // --- pieces ---

    private void begin(String screen, String titleText, String backTarget) {
        prepare(screen, backTarget);
        title.setText(titleText);
        back.setContentDescription("Voltar para configurações");
        close.setContentDescription(
            "main".equals(screen) ? "Fechar configurações" : "Fechar " + titleText.toLowerCase(PT_BR)
        );
    }

    private void prepare(String screen, String backTarget) {
        header.setVisibility(View.VISIBLE);
        title.setVisibility(View.VISIBLE);
        headerTabs.removeAllViews();
        headerTabs.setVisibility(View.GONE);
        backScreen = backTarget;
        back.setVisibility(backTarget != null ? View.VISIBLE : View.GONE);
        items.removeAllViews();
        if (!screen.equals(shownScreen)) scroll.scrollTo(0, 0);
        shownScreen = screen;
    }

    private View navCard(
        int icon,
        int iconColor,
        int iconBackground,
        String titleText,
        String summary,
        TextView label,
        Runnable onTap
    ) {
        LinearLayout row = new LinearLayout(activity);
        row.setOrientation(LinearLayout.HORIZONTAL);
        row.setGravity(Gravity.CENTER_VERTICAL);
        boolean hasSummary = summary != null && !summary.isEmpty();
        row.setMinimumHeight(dp(hasSummary ? 46 : 44));
        row.setPadding(dp(12), dp(8), dp(12), dp(8));
        row.setBackground(surface(CARD, BORDER, 12, true));

        FrameLayout iconBox = new FrameLayout(activity);
        iconBox.setBackground(surface(iconBackground, 0, 8, false));
        iconBox.addView(icon(icon, iconColor), new FrameLayout.LayoutParams(dp(14), dp(14), Gravity.CENTER));
        row.addView(iconBox, new LinearLayout.LayoutParams(dp(28), dp(28)));

        LinearLayout texts = new LinearLayout(activity);
        texts.setOrientation(LinearLayout.VERTICAL);
        texts.addView(text(titleText, 12.5f, WHITE, semibold, 1));
        if (hasSummary) {
            texts.addView(text(summary, 11f, SLATE_400, Typeface.DEFAULT, 1), topMargin(2));
        }
        LinearLayout.LayoutParams textParams = weighted();
        textParams.setMarginStart(dp(10));
        row.addView(texts, textParams);

        if (label.getText().length() > 0) {
            LinearLayout.LayoutParams labelParams = wrap();
            labelParams.setMarginStart(dp(10));
            row.addView(label, labelParams);
        }
        LinearLayout.LayoutParams chevronParams = new LinearLayout.LayoutParams(dp(14), dp(14));
        chevronParams.setMarginStart(dp(6));
        row.addView(icon(R.drawable.ic_menu_chevron_right, SLATE_500), chevronParams);
        row.setOnClickListener(v -> onTap.run());
        return row;
    }

    private void addActionRow(LinearLayout block, int icon, String label, String detail, Runnable onTap) {
        if (block.getChildCount() > 0) {
            View divider = new View(activity);
            divider.setBackgroundColor(0x0FFFFFFF);
            block.addView(divider, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, Math.max(1, dp(1))));
        }
        LinearLayout row = new LinearLayout(activity);
        row.setOrientation(LinearLayout.HORIZONTAL);
        row.setGravity(Gravity.CENTER_VERTICAL);
        row.setMinimumHeight(dp(40));
        row.setPadding(dp(12), dp(8), dp(12), dp(8));
        row.setBackground(new RippleDrawable(ColorStateList.valueOf(PRESSED), null, new ColorDrawable(Color.WHITE)));
        row.addView(icon(icon, SLATE_400), new LinearLayout.LayoutParams(dp(14), dp(14)));
        LinearLayout.LayoutParams labelParams = weighted();
        labelParams.setMarginStart(dp(10));
        row.addView(text(label, 12f, SLATE_200, medium, 1), labelParams);
        if (!detail.isEmpty()) {
            LinearLayout.LayoutParams detailParams = wrap();
            detailParams.setMarginStart(dp(8));
            row.addView(text(detail, 11f, SLATE_400, Typeface.DEFAULT, 1), detailParams);
        }
        row.setOnClickListener(v -> onTap.run());
        block.addView(row, matchWidth());
    }

    private View qualityOption(PlayerMenuModel.QualityOption option, boolean active) {
        LinearLayout row = optionRow(active, 44, true);
        LinearLayout labels = row(8);
        labels.setGravity(Gravity.CENTER_VERTICAL);
        labels.addView(text(option.label, 13f, active ? WHITE : SLATE_200, mono, 1));
        if (!option.tierBadge.isEmpty()) {
            labels.addView(badge(option.tierBadge, active ? BADGE_ACTIVE : BADGE_IDLE));
        }
        row.addView(labels, weighted());
        if (active) row.addView(check(), checkParams());
        int index = option.streamIndex;
        row.setOnClickListener(v -> actions.selectStream(index));
        return row;
    }

    /** The only quality of the server: no tap, always checked. */
    private View singleQuality(PlayerMenuModel.QualityOption option) {
        LinearLayout row = optionRow(true, 48, false);
        LinearLayout texts = new LinearLayout(activity);
        texts.setOrientation(LinearLayout.VERTICAL);
        LinearLayout labels = row(6);
        labels.setGravity(Gravity.CENTER_VERTICAL);
        labels.addView(text(option.label, 13f, WHITE, mono, 1));
        if (!option.tierBadge.isEmpty()) labels.addView(badge(option.tierBadge, BADGE_ACTIVE));
        texts.addView(labels);
        texts.addView(text("Qualidade única disponível neste servidor", 11f, SLATE_400, Typeface.DEFAULT, 2), topMargin(2));
        row.addView(texts, weighted());
        row.addView(check(), checkParams());
        return row;
    }

    private View speedCell(float speed, boolean active) {
        LinearLayout cell = new LinearLayout(activity);
        cell.setOrientation(LinearLayout.VERTICAL);
        cell.setGravity(Gravity.CENTER);
        cell.setMinimumHeight(dp(44));
        cell.setPadding(dp(8), dp(6), dp(8), dp(6));
        cell.setBackground(surface(active ? ORANGE : CARD, active ? ORANGE : BORDER, 12, true));
        cell.addView(text(speedText(speed), 12f, active ? ON_ORANGE : SLATE_200, mono, 1), wrap());
        if (Math.abs(speed - 1f) < 0.001f) {
            cell.addView(text("Normal", 9.5f, active ? 0xCC0B0D12 : SLATE_400, medium, 1), wrap());
        }
        cell.setOnClickListener(v -> actions.selectSpeed(speed));
        return cell;
    }

    /** The web's `${speed}×`: "1×", "0.75×", "2×". */
    static String speedText(float speed) {
        if (speed == Math.rint(speed)) return ((int) speed) + "×";
        return Float.toString(speed) + "×";
    }

    private LinearLayout optionRow(boolean active, int minHeightDp, boolean pressable) {
        LinearLayout row = new LinearLayout(activity);
        row.setOrientation(LinearLayout.HORIZONTAL);
        row.setGravity(Gravity.CENTER_VERTICAL);
        row.setMinimumHeight(dp(minHeightDp));
        row.setPadding(dp(12), dp(8), dp(12), dp(8));
        row.setBackground(surface(active ? CARD_ACTIVE : CARD, active ? ORANGE : BORDER, 12, pressable));
        return row;
    }

    private TextView pill(String value, int[] colors, float sizeSp, Typeface typeface) {
        TextView pill = text(value == null ? "" : value, sizeSp, colors[0], typeface, 1);
        pill.setBackground(surface(colors[2], colors[1], 6, false));
        pill.setPadding(dp(8), dp(2), dp(8), dp(2));
        pill.setGravity(Gravity.CENTER);
        return pill;
    }

    private TextView badge(String value, int[] colors) {
        TextView badge = text(value, 10f, colors[0], semibold, 1);
        badge.setBackground(surface(colors[2], colors[1], 6, false));
        badge.setPadding(dp(6), dp(2), dp(6), dp(2));
        return badge;
    }

    private TextView text(String value, float sizeSp, int color, Typeface typeface, int maxLines) {
        TextView view = new TextView(activity);
        view.setText(value);
        view.setTextSize(TypedValue.COMPLEX_UNIT_SP, sizeSp);
        view.setTextColor(color);
        view.setTypeface(typeface);
        view.setIncludeFontPadding(false);
        view.setMaxLines(maxLines);
        view.setEllipsize(TextUtils.TruncateAt.END);
        return view;
    }

    private ImageView icon(int drawable, int color) {
        ImageView image = new ImageView(activity);
        image.setImageResource(drawable);
        image.setImageTintList(ColorStateList.valueOf(color));
        image.setScaleType(ImageView.ScaleType.FIT_CENTER);
        image.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        return image;
    }

    private ImageView check() {
        return icon(R.drawable.ic_menu_check, ORANGE);
    }

    private LinearLayout.LayoutParams checkParams() {
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(dp(16), dp(16));
        params.setMarginStart(dp(10));
        return params;
    }

    /** Vertical list with gapDp between its children. */
    private LinearLayout column(int gapDp) {
        LinearLayout column = new LinearLayout(activity);
        column.setOrientation(LinearLayout.VERTICAL);
        column.setDividerDrawable(gap(gapDp));
        column.setShowDividers(LinearLayout.SHOW_DIVIDER_MIDDLE);
        column.setLayoutParams(matchWidth());
        return column;
    }

    /** Horizontal line with gapDp between its children. */
    private LinearLayout row(int gapDp) {
        LinearLayout row = new LinearLayout(activity);
        row.setOrientation(LinearLayout.HORIZONTAL);
        row.setDividerDrawable(gap(gapDp));
        row.setShowDividers(LinearLayout.SHOW_DIVIDER_MIDDLE);
        row.setLayoutParams(matchWidth());
        return row;
    }

    private Drawable gap(int sizeDp) {
        GradientDrawable gap = new GradientDrawable();
        gap.setColor(Color.TRANSPARENT);
        gap.setSize(dp(sizeDp), dp(sizeDp));
        return gap;
    }

    /** Rounded surface with a 1 dp border (none when stroke is 0) and, if pressable, a ripple. */
    private Drawable surface(int fill, int stroke, int radiusDp, boolean pressable) {
        GradientDrawable shape = new GradientDrawable();
        shape.setCornerRadius(dp(radiusDp));
        shape.setColor(fill);
        if (stroke != 0) shape.setStroke(Math.max(1, dp(1)), stroke);
        if (!pressable) return shape;
        GradientDrawable mask = new GradientDrawable();
        mask.setCornerRadius(dp(radiusDp));
        mask.setColor(Color.WHITE);
        return new RippleDrawable(ColorStateList.valueOf(PRESSED), shape, mask);
    }

    private static int[] audioColors(String tone) {
        if ("emerald".equals(tone)) return AUDIO_EMERALD;
        if ("sky".equals(tone)) return AUDIO_SKY;
        if ("amber".equals(tone)) return AUDIO_AMBER;
        return AUDIO_NEUTRAL;
    }

    private LinearLayout.LayoutParams topMargin(int marginDp) {
        LinearLayout.LayoutParams params = wrap();
        params.topMargin = dp(marginDp);
        return params;
    }

    private static LinearLayout.LayoutParams weighted() {
        return new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
    }

    private static LinearLayout.LayoutParams wrap() {
        return new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
    }

    private static LinearLayout.LayoutParams matchWidth() {
        return new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
    }

    private int dp(float value) {
        return Math.round(value * density);
    }
}
