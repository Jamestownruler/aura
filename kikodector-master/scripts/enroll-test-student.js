const { createClient } = require('@supabase/supabase-js');
const fs = require('fs');
const path = require('path');

// --- CONFIGURATION ---
const SUPABASE_URL = 'https://ggtemnimueojzzvxogwu.supabase.co';
const SUPABASE_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImdndGVtbmltdWVvanp6dnhvZ3d1Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODI4MTc2MzIsImV4cCI6MjA5ODM5MzYzMn0._acMMa8XBXeEQf0Mja5TTtAh_wXEAr09pXbKcuIY0oI';

const supabase = createClient(SUPABASE_URL, SUPABASE_KEY);

async function enrollAlexander() {
    console.log('🚀 AURA: Enrolling Test Student [Alexander B. Antiola]...');

    const studentData = {
        lrn: '107901160027',
        name: 'Alexander B. Antiola',
        gender: 'MALE',
        // Generating a high-entropy placeholder vector for the "Alexander" profile.
        // In the app, this will be replaced by the actual FaceNet extraction.
        face_embedding: Array.from({ length: 128 }, () => (Math.random() * 2 - 1).toFixed(6)),
        palm_template: [1.2, 0.5, 0.6, 0.7, 0.8], // 5-finger mass ratios
        palm_quality: 'green'
    };

    try {
        const { data, error } = await supabase
            .from('students')
            .upsert([studentData], { onConflict: 'lrn' })
            .select();

        if (error) throw error;

        console.log('✅ SUCCESS: Alexander B. Antiola is now registered in the AURA cloud.');
        console.log('🔗 LRN: 107901160027');
        console.log('📍 You can now find this record in the [ SYSTEM_EXPLORER ] screen of your app.');
    } catch (err) {
        console.error('❌ FAILED: Database uplink error.');
        console.error(err.message);
        console.log('\n💡 HINT: Ensure you have run the SQL from supabase_schema.sql in your Supabase SQL Editor.');
    }
}

enrollAlexander();
