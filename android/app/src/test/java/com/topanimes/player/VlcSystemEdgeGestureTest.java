package com.topanimes.player;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class VlcSystemEdgeGestureTest {

    // Tela de 1080 px de altura, faixa de cima de 96 px (barra de notificações) e de baixo de 63 px.
    private static final int HEIGHT = 1080;
    private static final int TOP = 96;
    private static final int BOTTOM = 63;

    @Test
    public void touchWherePullingTheNotificationBarStartsIsASystemEdge() {
        assertTrue(VlcPlayerActivity.isInSystemBarEdge(0f, HEIGHT, TOP, BOTTOM));
        assertTrue(VlcPlayerActivity.isInSystemBarEdge(40f, HEIGHT, TOP, BOTTOM));
        assertTrue(VlcPlayerActivity.isInSystemBarEdge(96f, HEIGHT, TOP, BOTTOM));
    }

    @Test
    public void touchOnTheNavigationGestureAreaIsASystemEdge() {
        assertTrue(VlcPlayerActivity.isInSystemBarEdge(1079f, HEIGHT, TOP, BOTTOM));
        assertTrue(VlcPlayerActivity.isInSystemBarEdge(1017f, HEIGHT, TOP, BOTTOM));
    }

    @Test
    public void touchInTheMiddleOfThePlayerStillControlsBrightnessAndVolume() {
        assertFalse(VlcPlayerActivity.isInSystemBarEdge(97f, HEIGHT, TOP, BOTTOM));
        assertFalse(VlcPlayerActivity.isInSystemBarEdge(540f, HEIGHT, TOP, BOTTOM));
        assertFalse(VlcPlayerActivity.isInSystemBarEdge(1016f, HEIGHT, TOP, BOTTOM));
    }

    @Test
    public void withoutSystemBarsOrSizeNothingIsBlocked() {
        // Janela que não encosta em nenhuma barra (ex.: tela dividida) e casos inválidos.
        assertFalse(VlcPlayerActivity.isInSystemBarEdge(0f, HEIGHT, 0, 0));
        assertFalse(VlcPlayerActivity.isInSystemBarEdge(1079f, HEIGHT, TOP, 0));
        assertFalse(VlcPlayerActivity.isInSystemBarEdge(10f, 0, TOP, BOTTOM));
        assertFalse(VlcPlayerActivity.isInSystemBarEdge(Float.NaN, HEIGHT, TOP, BOTTOM));
    }
}
